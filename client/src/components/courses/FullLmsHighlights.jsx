import {
  Award,
  BookOpen,
  Bot,
  Briefcase,
  ClipboardCheck,
  FileText,
  FolderKanban,
  Headphones,
  Layers,
  Rocket,
} from 'lucide-react';

/**
 * Shared Full LMS benefits metadata rendered in both the Browse Courses banner
 * and the Full LMS enrollment page.
 */
export const FULL_LMS_BENEFITS = [
  {
    label: 'All Courses',
    description: 'Complete access to every foundational & advanced analytics course.',
    icon: BookOpen,
    tone: 'blue',
  },
  {
    label: 'Study Materials',
    description: 'Downloadable handbooks, cheat sheets, notebooks & real datasets.',
    icon: FileText,
    tone: 'purple',
  },
  {
    label: 'Practical Assessments',
    description: 'Hands-on coding exercises, case evaluations & skill checks.',
    icon: ClipboardCheck,
    tone: 'cyan',
  },
  {
    label: 'Certificates',
    description: 'Verified completion certificates to showcase your credentials.',
    icon: Award,
    tone: 'blue',
  },
  {
    label: 'Placement Guidance',
    description: 'Dedicated resume reviews, interview prep & career coaching.',
    icon: Briefcase,
    tone: 'purple',
  },
  {
    label: 'Live Mentor Assist',
    description: 'Direct doubt resolution and guidance from industry mentors.',
    icon: Headphones,
    tone: 'cyan',
  },
  {
    label: 'Sectorwise Industrial Projects',
    description: 'Real-world industry projects across finance, retail & healthcare.',
    icon: Layers,
    tone: 'blue',
  },
  {
    label: 'Placement Drive Access',
    description: 'Eligibility for curated hiring drives and partner opportunities.',
    icon: Rocket,
    tone: 'purple',
  },
  {
    label: 'AI Job Portal',
    description: 'AI-driven role matching, skill fit insights & curated job alerts.',
    icon: Bot,
    tone: 'cyan',
  },
  {
    label: 'Project Portal',
    description: 'Structured project hub to build and present your work portfolio.',
    icon: FolderKanban,
    tone: 'blue',
  },
];

const TONE_CLASSES = {
  blue: 'bg-[#4361EE]/10 text-[#4361EE] ring-[#4361EE]/20',
  purple: 'bg-[#7C3AED]/10 text-[#7C3AED] ring-[#7C3AED]/20',
  cyan: 'bg-[#06B6D4]/12 text-[#0891B2] ring-[#06B6D4]/25',
};

export function benefitToneClass(tone) {
  return TONE_CLASSES[tone] || TONE_CLASSES.blue;
}

/**
 * Clean vector illustration of laptop, study books, and graduation cap styled
 * in the Analytics Avenue palette.
 */
export function FullLmsIllustration({ className = '' }) {
  return (
    <div
      className={`relative flex h-28 w-32 sm:h-32 sm:w-36 items-center justify-center rounded-xl bg-gradient-to-br from-[#4361EE]/[0.07] via-[#FFFFFF] to-[#06B6D4]/[0.09] p-3 ring-1 ring-[#4361EE]/15 shadow-2xs ${className}`}
    >
      <svg viewBox="0 0 180 130" className="h-full w-full" fill="none" aria-hidden="true">
        <rect x="42" y="24" width="96" height="62" rx="8" fill="#FFFFFF" stroke="#4361EE" strokeWidth="2.5" />
        <rect x="49" y="31" width="82" height="44" rx="4" fill="#F1F5F9" />
        <path d="M58 63L72 52L85 58L104 42L120 49" stroke="#4361EE" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="104" cy="42" r="3" fill="#06B6D4" />
        <circle cx="120" cy="49" r="3" fill="#7C3AED" />
        <path d="M30 86H150L142 96H38L30 86Z" fill="#4361EE" />
        <rect x="20" y="96" width="50" height="10" rx="2.5" fill="#7C3AED" />
        <rect x="24" y="87" width="42" height="9" rx="2" fill="#06B6D4" />
        <path d="M138 22L160 31L138 40L116 31L138 22Z" fill="#101827" />
        <path d="M126 36V45C126 48 150 48 150 45V36" stroke="#1E293B" strokeWidth="2" fill="#4361EE" />
        <path d="M158 32V46" stroke="#06B6D4" strokeWidth="2" strokeLinecap="round" />
        <circle cx="158" cy="48" r="2.2" fill="#06B6D4" />
      </svg>
    </div>
  );
}
