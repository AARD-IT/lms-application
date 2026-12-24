const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const {
  MIXED_VALUE,
  computeCourseResourcesVersion,
  runWithOptionalTransaction,
  getCourseTopicsPayload,
  saveCourseTopics,
} = require('../src/services/courseResourceTopicService');

test('computeCourseResourcesVersion is order-independent across arrays and changes when any resource changes', () => {
  const idA = makeOid();
  const idB = makeOid();
  const dA = { _id: idA, title: 'A', url: 'https://a.com', updatedAt: '2026-12-24T00:00:00.000Z' };
  const dB = { _id: idB, title: 'B', url: 'https://b.com', updatedAt: '2026-12-24T00:00:00.000Z' };
  assert.equal(computeCourseResourcesVersion([dA, dB]), computeCourseResourcesVersion([dB, dA]));
  assert.notEqual(
    computeCourseResourcesVersion([dA, dB]),
    computeCourseResourcesVersion([{ ...dA, title: 'A2' }, dB])
  );
});

function makeOid() {
  return new mongoose.Types.ObjectId();
}

/**
 * In-memory Mongoose-like harness simulating Course, Resource, ResourceAccess,
 * and mongoose.startSession() (both replica-set transaction & standalone modes).
 */
function createMemoryHarness({ transactionMode = 'replica_set' } = {}) {
  const courses = [];
  const resources = [];
  const accesses = [];

  class FakeResourceDoc {
    constructor(data) {
      Object.assign(this, {
        _id: makeOid(),
        uuid: `uuid-${Math.random().toString(36).slice(2, 10)}`,
        driveFolderId: null,
        nodes: [],
        topicId: '',
        topicTitle: '',
        topicOrder: 0,
        resourceGroup: 'materials',
        itemOrder: 0,
        description: '',
        category: 'General',
        visibility: 'all_learners',
        isActive: true,
        isGlobal: false,
        isPlacementChecklist: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      });
    }
    set(patch) {
      Object.assign(this, patch);
    }
    async save(opts = {}) {
      this.updatedAt = new Date();
      const idx = resources.findIndex((r) => String(r._id) === String(this._id));
      const storeTarget = opts.session?._pendingResources || resources;
      const existingIdx = storeTarget.findIndex((r) => String(r._id) === String(this._id));
      if (existingIdx >= 0) {
        storeTarget[existingIdx] = cloneDoc(this);
      } else if (idx >= 0) {
        storeTarget.push(cloneDoc(this));
      } else {
        storeTarget.push(cloneDoc(this));
      }
      return this;
    }
  }

  function cloneDoc(d) {
    return JSON.parse(JSON.stringify(d));
  }

  function matchFilter(doc, filter = {}) {
    for (const [k, v] of Object.entries(filter)) {
      if (k === '_id' && v && typeof v === 'object' && Array.isArray(v.$in)) {
        if (!v.$in.map(String).includes(String(doc._id))) return false;
      } else if (k === 'resourceId' && v && typeof v === 'object' && Array.isArray(v.$in)) {
        if (!v.$in.map(String).includes(String(doc.resourceId))) return false;
      } else if (v && typeof v === 'object' && '$ne' in v) {
        if (doc[k] === v.$ne) return false;
      } else if (String(doc[k] ?? '') !== String(v ?? '')) {
        return false;
      }
    }
    return true;
  }

  const FakeCourse = {
    seed(c) {
      courses.push(c);
    },
    findById(id) {
      const found = courses.find((c) => String(c._id) === String(id)) || null;
      return {
        select() {
          return this;
        },
        lean: async () => found,
      };
    },
  };

  const FakeResource = {
    _rows: resources,
    seed(r) {
      resources.push(new FakeResourceDoc(r));
    },
    find(filter = {}) {
      let matched = resources.filter((d) => matchFilter(d, filter)).map((d) => new FakeResourceDoc(cloneDoc(d)));
      const chain = {
        sort() {
          matched = [...matched].sort(
            (a, b) =>
              Number(a.topicOrder || 0) - Number(b.topicOrder || 0) ||
              Number(a.itemOrder || 0) - Number(b.itemOrder || 0) ||
              new Date(a.createdAt) - new Date(b.createdAt)
          );
          return chain;
        },
        lean: async () => matched.map(cloneDoc),
        then(resolve, reject) {
          return Promise.resolve(matched).then(resolve, reject);
        },
      };
      return chain;
    },
    async create(input, opts = {}) {
      const list = Array.isArray(input) ? input : [input];
      const storeTarget = opts.session?._pendingResources || resources;
      const created = list.map((item) => {
        const doc = new FakeResourceDoc(item);
        storeTarget.push(cloneDoc(doc));
        return doc;
      });
      return Array.isArray(input) ? created : created[0];
    },
    deleteMany(filter = {}) {
      let sessionRef = null;
      const q = {
        session(s) {
          sessionRef = s;
          return q;
        },
        then(resolve, reject) {
          const target = sessionRef?._pendingResources || resources;
          for (let i = target.length - 1; i >= 0; i--) {
            if (matchFilter(target[i], filter)) target.splice(i, 1);
          }
          return Promise.resolve({ deletedCount: 1 }).then(resolve, reject);
        },
      };
      return q;
    },
  };

  const FakeResourceAccess = {
    _rows: accesses,
    seed(a) {
      accesses.push(a);
    },
    async aggregate(pipeline) {
      const ids = new Set((pipeline?.[0]?.$match?.resourceId?.$in || []).map(String));
      const counts = new Map();
      for (const a of accesses) {
        const key = String(a.resourceId);
        if (!ids.has(key)) continue;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return Array.from(counts.entries()).map(([_id, count]) => ({ _id, count }));
    },
    deleteMany(filter = {}) {
      let sessionRef = null;
      const q = {
        session(s) {
          sessionRef = s;
          return q;
        },
        then(resolve, reject) {
          const target = sessionRef?._pendingAccesses || accesses;
          for (let i = target.length - 1; i >= 0; i--) {
            if (matchFilter(target[i], filter)) target.splice(i, 1);
          }
          return Promise.resolve({ deletedCount: 1 }).then(resolve, reject);
        },
      };
      return q;
    },
  };

  const FakeMongoose = {
    async startSession() {
      let ended = false;
      const session = {
        _pendingResources: null,
        _pendingAccesses: null,
        async withTransaction(fn) {
          if (transactionMode === 'standalone') {
            const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
            err.code = 20;
            throw err;
          }
          // Shadow copies rolled back unless withTransaction succeeds without throwing
          session._pendingResources = resources.map(cloneDoc);
          session._pendingAccesses = accesses.map(cloneDoc);
          await fn();
          resources.splice(0, resources.length, ...session._pendingResources);
          accesses.splice(0, accesses.length, ...session._pendingAccesses);
        },
        async endSession() {
          ended = true;
        },
        isEnded: () => ended,
      };
      return session;
    },
  };

  return {
    courses,
    resources,
    accesses,
    FakeCourse,
    FakeResource,
    FakeResourceAccess,
    FakeMongoose,
  };
}

test('loads existing topics grouped cleanly and surfaces Mixed visibility, category, inactive, grants, Drive folders & legacy http://', async () => {
  const h = createMemoryHarness();
  const courseId = makeOid();
  h.FakeCourse.seed({ _id: courseId, title: 'Generative AI', slug: 'generative-ai' });

  const id1 = makeOid();
  const id2 = makeOid();
  h.FakeResource.seed({
    _id: id1,
    courseId,
    topicId: 't-linear',
    topicTitle: 'Linear Regression',
    topicOrder: 0,
    resourceGroup: 'notes',
    itemOrder: 0,
    type: 'pdf',
    title: 'Derivation Notes',
    url: 'http://legacy.example.com/notes.pdf',
    category: 'Lecture Notes',
    visibility: 'enrolled_only',
    description: 'Important gradient descent derivation',
    isActive: false,
    nodes: [],
  });
  h.FakeResource.seed({
    _id: id2,
    courseId,
    topicId: 't-linear',
    topicTitle: 'Linear Regression',
    topicOrder: 0,
    resourceGroup: 'materials',
    itemOrder: 0,
    type: 'link',
    title: 'Dataset Folder',
    url: 'https://drive.google.com/drive/folders/1AbCdEfGhIjK',
    category: 'Datasets',
    visibility: 'restricted',
    description: 'Includes sample CSVs',
    isActive: true,
    nodes: [{ uuid: 'n1', parentUuid: 'r1', driveId: 'f1', title: 'Subfolder', isFolder: true }],
  });
  h.FakeResourceAccess.seed({ _id: makeOid(), resourceId: id2, studentId: makeOid(), courseId });
  h.FakeResourceAccess.seed({ _id: makeOid(), resourceId: id2, studentId: makeOid(), courseId });

  const payload = await getCourseTopicsPayload(courseId, {
    Course: h.FakeCourse,
    Resource: h.FakeResource,
    ResourceAccess: h.FakeResourceAccess,
  });

  assert.equal(payload.topics.length, 1);
  const topic = payload.topics[0];
  assert.equal(topic.visibility, MIXED_VALUE);
  assert.equal(topic.category, MIXED_VALUE);
  assert.equal(topic.notes.length, 1);
  assert.equal(topic.materials.length, 1);
  assert.equal(topic.notes[0].isActive, false);
  assert.equal(topic.notes[0].isLegacyHttp, true);
  assert.equal(topic.materials[0].hasDriveFolder, true);
  assert.equal(topic.materials[0].grantCount, 2);
});

test('Mixed visibility/category and non-row fields (description, isActive, uuid) are preserved when saving topic renames/additions', async () => {
  const h = createMemoryHarness();
  const courseId = makeOid();
  h.FakeCourse.seed({ _id: courseId, title: 'Generative AI', slug: 'generative-ai' });

  const id1 = makeOid();
  const id2 = makeOid();
  h.FakeResource.seed({
    _id: id1,
    uuid: 'stable-uuid-1',
    courseId,
    topicId: 't1',
    topicTitle: 'Linear Regression',
    topicOrder: 0,
    resourceGroup: 'notes',
    itemOrder: 0,
    type: 'pdf',
    title: 'Notes 1',
    url: 'http://legacy.example.com/old.pdf',
    category: 'Lecture Notes',
    visibility: 'enrolled_only',
    description: 'Preserved description',
    isActive: false,
  });
  h.FakeResource.seed({
    _id: id2,
    uuid: 'stable-uuid-2',
    courseId,
    topicId: 't1',
    topicTitle: 'Linear Regression',
    topicOrder: 0,
    resourceGroup: 'materials',
    itemOrder: 0,
    type: 'slides',
    title: 'Deck 1',
    url: 'https://drive.google.com/presentation/d/abc/edit',
    category: 'Project Files',
    visibility: 'admin_only',
    description: 'Admin-only deck description',
    isActive: true,
  });

  const initial = await getCourseTopicsPayload(courseId, {
    Course: h.FakeCourse,
    Resource: h.FakeResource,
    ResourceAccess: h.FakeResourceAccess,
  });

  const saved = await saveCourseTopics(
    courseId,
    {
      expectedVersion: initial.version,
      deletedResourceIds: [],
      topics: [
        {
          ...initial.topics[0],
          topicTitle: 'Linear & Ridge Regression',
          materials: [
            ...initial.topics[0].materials,
            {
              type: 'link',
              title: 'Added https reference',
              url: 'https://drive.google.com/file/d/xyz/view',
            },
          ],
        },
      ],
    },
    {
      Course: h.FakeCourse,
      Resource: h.FakeResource,
      ResourceAccess: h.FakeResourceAccess,
      mongooseLib: h.FakeMongoose,
    }
  );

  assert.equal(saved.summary.usedTransaction, true);
  assert.equal(saved.summary.createdCount, 1);
  assert.equal(saved.summary.updatedCount, 2);

  const r1 = h.resources.find((r) => String(r._id) === String(id1));
  const r2 = h.resources.find((r) => String(r._id) === String(id2));
  const rAdded = h.resources.find((r) => r.title === 'Added https reference');

  assert.equal(r1.uuid, 'stable-uuid-1');
  assert.equal(r1.topicTitle, 'Linear & Ridge Regression');
  assert.equal(r1.visibility, 'enrolled_only');
  assert.equal(r1.category, 'Lecture Notes');
  assert.equal(r1.description, 'Preserved description');
  assert.equal(r1.isActive, false);
  assert.equal(r1.url, 'http://legacy.example.com/old.pdf');

  assert.equal(r2.uuid, 'stable-uuid-2');
  assert.equal(r2.visibility, 'admin_only');
  assert.equal(r2.category, 'Project Files');
  assert.equal(r2.description, 'Admin-only deck description');

  // New item under Mixed topic must not default to all_learners (widening access)
  assert.notEqual(rAdded.visibility, 'all_learners');
});

test('Rejects edited legacy http:// links while allowing unchanged http:// links, and rejects empty topics', async () => {
  const h = createMemoryHarness();
  const courseId = makeOid();
  h.FakeCourse.seed({ _id: courseId, title: 'GenAI' });

  const id1 = makeOid();
  h.FakeResource.seed({
    _id: id1,
    courseId,
    topicId: 't1',
    topicTitle: 'Topic 1',
    topicOrder: 0,
    resourceGroup: 'notes',
    itemOrder: 0,
    title: 'Old Note',
    url: 'http://legacy.example.com/file.pdf',
  });

  const initial = await getCourseTopicsPayload(courseId, {
    Course: h.FakeCourse,
    Resource: h.FakeResource,
    ResourceAccess: h.FakeResourceAccess,
  });

  // 1. Edited URL to another http:// must fail
  await assert.rejects(
    saveCourseTopics(
      courseId,
      {
        expectedVersion: initial.version,
        deletedResourceIds: [],
        topics: [
          {
            ...initial.topics[0],
            notes: [{ ...initial.topics[0].notes[0], url: 'http://other.example.com/new.pdf' }],
          },
        ],
      },
      {
        Course: h.FakeCourse,
        Resource: h.FakeResource,
        ResourceAccess: h.FakeResourceAccess,
        mongooseLib: h.FakeMongoose,
      }
    ),
    (err) => {
      assert.equal(err.status, 400);
      assert.equal(err.code, 'VALIDATION_ERROR');
      assert.ok(err.fieldErrors.topics.t1.items[String(id1)].url);
      return true;
    }
  );

  // 2. Empty topic (0 notes & 0 materials) must fail and not silently drop
  await assert.rejects(
    saveCourseTopics(
      courseId,
      {
        expectedVersion: initial.version,
        deletedResourceIds: [],
        topics: [
          initial.topics[0],
          { topicId: 't-empty', topicTitle: 'Empty Topic', notes: [], materials: [] },
        ],
      },
      {
        Course: h.FakeCourse,
        Resource: h.FakeResource,
        ResourceAccess: h.FakeResourceAccess,
        mongooseLib: h.FakeMongoose,
      }
    ),
    (err) => {
      assert.equal(err.status, 400);
      assert.ok(err.fieldErrors.topics['t-empty'].empty);
      return true;
    }
  );

  // Verify nothing was mutated in storage
  assert.equal(h.resources.length, 1);
  assert.equal(h.resources[0].url, 'http://legacy.example.com/file.pdf');
});

test('Deletes only explicitly removed IDs, aborts if existing IDs are missing from payload, and detects stale concurrency versions', async () => {
  const h = createMemoryHarness();
  const courseId = makeOid();
  h.FakeCourse.seed({ _id: courseId, title: 'GenAI' });

  const id1 = makeOid();
  const id2 = makeOid();
  h.FakeResource.seed({
    _id: id1,
    courseId,
    topicId: 't1',
    topicTitle: 'Topic 1',
    topicOrder: 0,
    resourceGroup: 'notes',
    itemOrder: 0,
    title: 'Keep Me',
    url: 'https://drive.google.com/file/d/keep/view',
  });
  h.FakeResource.seed({
    _id: id2,
    courseId,
    topicId: 't1',
    topicTitle: 'Topic 1',
    topicOrder: 0,
    resourceGroup: 'materials',
    itemOrder: 0,
    title: 'Delete Me',
    url: 'https://drive.google.com/file/d/del/view',
  });
  h.FakeResourceAccess.seed({ _id: makeOid(), resourceId: id2, studentId: makeOid(), courseId });

  const initial = await getCourseTopicsPayload(courseId, {
    Course: h.FakeCourse,
    Resource: h.FakeResource,
    ResourceAccess: h.FakeResourceAccess,
  });

  // 1. Omitting id2 without placing it in deletedResourceIds must abort
  await assert.rejects(
    saveCourseTopics(
      courseId,
      {
        expectedVersion: initial.version,
        deletedResourceIds: [],
        topics: [{ ...initial.topics[0], materials: [] }],
      },
      {
        Course: h.FakeCourse,
        Resource: h.FakeResource,
        ResourceAccess: h.FakeResourceAccess,
        mongooseLib: h.FakeMongoose,
      }
    ),
    (err) => {
      assert.equal(err.status, 400);
      assert.equal(err.code, 'UNACCOUNTED_EXISTING_RESOURCES');
      return true;
    }
  );
  assert.equal(h.resources.length, 2);

  // 2. Stale version must fail with 409 Conflict
  await assert.rejects(
    saveCourseTopics(
      courseId,
      {
        expectedVersion: 'stale-hash',
        deletedResourceIds: [String(id2)],
        topics: [{ ...initial.topics[0], materials: [] }],
      },
      {
        Course: h.FakeCourse,
        Resource: h.FakeResource,
        ResourceAccess: h.FakeResourceAccess,
        mongooseLib: h.FakeMongoose,
      }
    ),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, 'STALE_COURSE_RESOURCES');
      return true;
    }
  );

  // 3. Explicit delete succeeds and cleans up ResourceAccess
  const saved = await saveCourseTopics(
    courseId,
    {
      expectedVersion: initial.version,
      deletedResourceIds: [String(id2)],
      topics: [{ ...initial.topics[0], materials: [] }],
    },
    {
      Course: h.FakeCourse,
      Resource: h.FakeResource,
      ResourceAccess: h.FakeResourceAccess,
      mongooseLib: h.FakeMongoose,
    }
  );
  assert.equal(saved.summary.deletedCount, 1);
  assert.equal(h.resources.length, 1);
  assert.equal(String(h.resources[0]._id), String(id1));
  assert.equal(h.accesses.length, 0);
});

test('runWithOptionalTransaction falls back cleanly on standalone MongoDB while preserving errors and aborts on replica set', async () => {
  const standalone = createMemoryHarness({ transactionMode: 'standalone' });
  const txRes = await runWithOptionalTransaction(async () => 'ok', standalone.FakeMongoose);
  assert.equal(txRes.usedTransaction, false);
  assert.equal(txRes.result, 'ok');

  const replica = createMemoryHarness({ transactionMode: 'replica_set' });
  const courseId = makeOid();
  replica.FakeCourse.seed({ _id: courseId, title: 'Course' });
  replica.FakeResource.seed({
    _id: makeOid(),
    courseId,
    topicId: 't1',
    topicTitle: 'Original',
    title: 'Original',
    url: 'https://example.com',
  });

  await assert.rejects(
    runWithOptionalTransaction(async (session) => {
      await replica.FakeResource.create([{ courseId, title: 'Partial', url: 'https://example.com/2' }], { session });
      throw new Error('boom');
    }, replica.FakeMongoose),
    /boom/
  );
  // Replica set rollback left resources untouched at 1
  assert.equal(replica.resources.length, 1);
});

test('Frontend utilities parse multi-line Drive links, compute Mixed/dirty state, and flag empty/error topics cleanly', async () => {
  const utilsUrl = pathToFileURL(
    path.resolve(__dirname, '..', '..', 'client', 'src', 'components', 'admin', 'courseResourceUtils.js')
  ).href;
  const utils = await import(utilsUrl);

  const parsed = utils.parseBulkResourceLinks(
    [
      'https://drive.google.com/file/d/123456/view',
      'http://insecure.example.com/bad',
      'https://drive.google.com/presentation/d/slides123/edit',
    ].join('\n'),
    'materials'
  );
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[1].type, 'slides');
  assert.deepEqual(parsed.invalidLines, ['http://insecure.example.com/bad']);

  const validation = utils.validateCourseTopicsDraft({
    courseId: 'c1',
    topics: [
      { topicId: 't1', topicTitle: 'Linear Regression', notes: [], materials: [] },
      {
        topicId: 't2',
        topicTitle: '',
        notes: [{ clientKey: 'n1', title: '', url: 'http://new-bad.com' }],
        materials: [],
      },
    ],
  });
  assert.equal(validation.valid, false);
  assert.equal(utils.topicHasValidationError(validation.errors, 't1'), true);
  assert.equal(utils.topicHasValidationError(validation.errors, 't2'), true);
  assert.ok(validation.errors.topics.t1.empty);
  assert.ok(validation.errors.topics.t2.topicTitle);
  assert.ok(validation.errors.topics.t2.items.n1.title);
  assert.ok(validation.errors.topics.t2.items.n1.url);
});

test('Learner Resource Library grouping orders folders by topicOrder, separates Notes/Materials, groups untopicked under General Materials, and hides empty folders', async () => {
  const groupingUrl = pathToFileURL(
    path.resolve(__dirname, '..', '..', 'client', 'src', 'utils', 'resourceTopics.js')
  ).href;
  const { groupCourseResourcesByTopic } = await import(groupingUrl);

  const folders = groupCourseResourcesByTopic([
    { id: 'r1', title: 'Legacy Sheet', topicId: '', topicTitle: '', resourceGroup: 'materials', itemOrder: 0 },
    {
      id: 'r2',
      title: 'Logistic Deck',
      topicId: 't-log',
      topicTitle: 'Logistic Regression',
      topicOrder: 1,
      resourceGroup: 'materials',
      itemOrder: 0,
    },
    {
      id: 'r3',
      title: 'Linear Notes',
      topicId: 't-lin',
      topicTitle: 'Linear Regression',
      topicOrder: 0,
      resourceGroup: 'notes',
      itemOrder: 0,
    },
  ]);

  assert.equal(folders.length, 3);
  assert.equal(folders[0].topicTitle, 'Linear Regression');
  assert.equal(folders[0].notes.length, 1);
  assert.equal(folders[0].materials.length, 0);
  assert.equal(folders[0].totalCount, 1);

  assert.equal(folders[1].topicTitle, 'Logistic Regression');
  assert.equal(folders[1].notes.length, 0);
  assert.equal(folders[1].materials.length, 1);

  assert.equal(folders[2].topicTitle, 'General Materials');
  assert.equal(folders[2].totalCount, 1);
  assert.equal(groupCourseResourcesByTopic([]).length, 0);
});
