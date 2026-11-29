const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('./src/models/Course');
const Resource = require('./src/models/Resource');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const resources = await Resource.find({}).populate('courseId', 'title slug');
  console.log(`--- TOTAL RESOURCES: ${resources.length} ---`);
  resources.forEach((r, i) => {
    console.log(`${i + 1}. [${r._id}] "${r.title}" | Course: ${r.courseId?.title || 'GLOBAL'} | Category: ${r.category} | Type: ${r.type} | Visibility: ${r.visibility} | isGlobal: ${r.isGlobal}`);
  });
  await mongoose.disconnect();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
