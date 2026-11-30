import type { IconType } from 'react-icons';
import {
  IoBedOutline,
  IoBodyOutline,
  IoBusinessOutline,
  IoCarOutline,
  IoDocumentTextOutline,
  IoEyeOutline,
  IoFitnessOutline,
  IoFlaskOutline,
  IoHeartOutline,
  IoLocationOutline,
  IoLockClosedOutline,
  IoMedicalOutline,
  IoPeopleOutline,
  IoPulseOutline,
  IoShieldCheckmarkOutline,
  IoSparklesOutline,
  IoStatsChartOutline,
} from 'react-icons/io5';

export interface NetworkMetric {
  value: number;
  suffix: string;
  label: string;
  detail: string;
}

export const NETWORK_METRICS: NetworkMetric[] = [
  {
    value: 76,
    suffix: '+',
    label: 'Verified Specialists',
    detail: 'BMDC-verified doctors across cardiology, neurology, trauma & pediatrics',
  },
  {
    value: 4,
    suffix: ' min',
    label: 'Average ER Pre-Alert',
    detail: 'Ambulance dispatch & receiving hospital handoff before arrival',
  },
  {
    value: 24,
    suffix: '/7',
    label: 'Emergency SOS Dispatch',
    detail: 'Live GPS routing, trauma-bay readiness & urgent blood alerts',
  },
  {
    value: 100,
    suffix: '%',
    label: 'Consent-Gated Records',
    detail: 'Encrypted medical history shared only with your treating care team',
  },
];

export interface DepartmentItem {
  id: string;
  title: string;
  specialtyQuery: string;
  icon: IconType;
  specialists: string;
  metricLabel: string;
  description: string;
  capabilities: string[];
}

export const DEPARTMENTS: DepartmentItem[] = [
  {
    id: 'cardiology',
    title: 'Cardiology & Vascular',
    specialtyQuery: 'Cardiology',
    icon: IoHeartOutline,
    specialists: '18+ Specialists',
    metricLabel: 'ECG & Cath Lab Ready',
    description:
      'Preventive cardiac screening, arrhythmia review, and rapid chest-pain emergency handoff to equipped cath labs.',
    capabilities: ['Echo & Holter reviews', 'Hypertension follow-up'],
  },
  {
    id: 'neurology',
    title: 'Neurology & Stroke',
    specialtyQuery: 'Neurology',
    icon: IoPulseOutline,
    specialists: '12+ Specialists',
    metricLabel: 'Golden-Hour Triage',
    description:
      'Acute stroke routing, migraine care, seizure clinics, and continuous neuroimaging records across hospitals.',
    capabilities: ['Acute stroke pathways', 'Neuro-rehab continuity'],
  },
  {
    id: 'orthopedics',
    title: 'Orthopedics & Trauma',
    specialtyQuery: 'Orthopedics',
    icon: IoBodyOutline,
    specialists: '14+ Surgeons',
    metricLabel: 'Trauma Bay Sync',
    description:
      'Fracture stabilization, joint care, sports recovery, and direct surgical ward bed coordination.',
    capabilities: ['Trauma OT scheduling', 'Post-op follow-up'],
  },
  {
    id: 'pediatrics',
    title: 'Pediatrics & Neonatal',
    specialtyQuery: 'Pediatrics',
    icon: IoPeopleOutline,
    specialists: '15+ Pediatricians',
    metricLabel: 'NICU Capacity Live',
    description:
      'Childhood immunization ledgers, pediatric tele-triage, growth milestones, and live neonatal ICU access.',
    capabilities: ['Digital vaccine ledger', '24/7 parent tele-consult'],
  },
  {
    id: 'diagnostics',
    title: 'Diagnostics & Pathology',
    specialtyQuery: 'Pathology',
    icon: IoFlaskOutline,
    specialists: '22+ Labs Linked',
    metricLabel: 'Direct Report Sync',
    description:
      'Verified blood panels, radiology orders, and structured lab reports delivered straight to your Health ID.',
    capabilities: ['Structured lab results', 'Doctor-ready summaries'],
  },
  {
    id: 'internal-medicine',
    title: 'Internal & Preventive Care',
    specialtyQuery: 'Medicine',
    icon: IoFitnessOutline,
    specialists: '24+ Physicians',
    metricLabel: 'Chronic Care Plans',
    description:
      'Primary care coordination, metabolic screening, diabetes management, and timely specialist referrals.',
    capabilities: ['Unified prescriptions', 'Care-team messaging'],
  },
];

export interface WardHub {
  id: string;
  name: string;
  city: string;
  handoffAvg: string;
  icuOpen: number;
  icuTotal: number;
  erOpen: number;
  erTotal: number;
  generalOpen: number;
  generalTotal: number;
  statusNote: string;
}

export const WARD_HUBS: WardHub[] = [
  {
    id: 'dhaka',
    name: 'Dhaka Central Hub',
    city: 'Dhaka',
    handoffAvg: '4 min handoff',
    icuOpen: 6,
    icuTotal: 24,
    erOpen: 9,
    erTotal: 18,
    generalOpen: 42,
    generalTotal: 120,
    statusNote: 'Cath lab & trauma bay on standby',
  },
  {
    id: 'rajshahi',
    name: 'Rajshahi Medical Network',
    city: 'Rajshahi',
    handoffAvg: '5 min handoff',
    icuOpen: 4,
    icuTotal: 16,
    erOpen: 7,
    erTotal: 14,
    generalOpen: 31,
    generalTotal: 85,
    statusNote: 'NICU & diagnostic lab sync live',
  },
  {
    id: 'chattogram',
    name: 'Chattogram Trauma Wing',
    city: 'Chattogram',
    handoffAvg: '6 min handoff',
    icuOpen: 5,
    icuTotal: 20,
    erOpen: 6,
    erTotal: 16,
    generalOpen: 28,
    generalTotal: 95,
    statusNote: 'Trauma ER & ambulance corridor clear',
  },
];

export interface UtilityService {
  title: string;
  subtitle: string;
  icon: IconType;
  to: string;
  badge: string;
}

export const UTILITY_SERVICES: UtilityService[] = [
  {
    title: 'Real-Time Bed Capacity',
    subtitle:
      'Check live ICU, emergency, and general ward availability and send pre-arrival admission requests.',
    icon: IoBedOutline,
    to: '/app/bed-booking',
    badge: 'CAPACITY',
  },
  {
    title: 'Portable Medical Records',
    subtitle:
      'Keep prescriptions, discharge notes, allergies, and lab reports organized inside one encrypted Health ID.',
    icon: IoDocumentTextOutline,
    to: '/app/records',
    badge: 'RECORDS',
  },
  {
    title: 'Diagnostic & Pharmacy Sync',
    subtitle:
      'Partner laboratories and pharmacies publish verified results and medication updates directly to your timeline.',
    icon: IoEyeOutline,
    to: '/login',
    badge: 'PARTNERS',
  },
];

export interface FeaturedDoctor {
  id: string;
  name: string;
  specialty: string;
  credentials: string;
  experienceYears: number;
  hospital: string;
  location: string;
  mode: 'Clinic & Video' | 'In-Person' | 'Video Priority';
  rating: number;
  reviews: number;
  status: 'available' | 'busy';
  statusLabel: string;
  image: string;
}

export const FEATURED_DOCTORS: FeaturedDoctor[] = [
  {
    id: 'dr-farhana',
    name: 'Dr. Farhana Rahman',
    specialty: 'Cardiology',
    credentials: 'MBBS, MD (Cardiology), FCPS',
    experienceYears: 16,
    hospital: 'National Heart & Vascular Hub',
    location: 'Dhaka Central',
    mode: 'Clinic & Video',
    rating: 4.9,
    reviews: 184,
    status: 'available',
    statusLabel: 'Slots open today',
    image: '/images/landing/doctor-female.webp',
  },
  {
    id: 'dr-tariqul',
    name: 'Dr. Tariqul Islam',
    specialty: 'Neurology',
    credentials: 'MBBS, FCPS, PhD (Neuro)',
    experienceYears: 21,
    hospital: 'Metropolitan Neuro Institute',
    location: 'Dhaka Central',
    mode: 'Clinic & Video',
    rating: 4.8,
    reviews: 142,
    status: 'available',
    statusLabel: 'Next slot 16:00',
    image: '/images/landing/doctor-male.webp',
  },
];

export interface RosterDoctor {
  id: string;
  name: string;
  initials: string;
  specialty: string;
  credentials: string;
  experienceYears: number;
  hospital: string;
  location: string;
  mode: 'Clinic & Video' | 'In-Person' | 'Video Priority';
  rating: number;
  status: 'available' | 'busy';
  statusLabel: string;
}

export const ROSTER_DOCTORS: RosterDoctor[] = [
  {
    id: 'dr-nusrat',
    name: 'Dr. Nusrat Jahan',
    initials: 'NJ',
    specialty: 'Pediatrics',
    credentials: 'MBBS, DCH, FCPS (Paed)',
    experienceYears: 11,
    hospital: 'Popular Diagnostic Centre',
    location: 'Rajshahi',
    mode: 'Clinic & Video',
    rating: 5.0,
    status: 'available',
    statusLabel: 'Online now',
  },
  {
    id: 'dr-mahmudul',
    name: 'Dr. Mahmudul Hasan',
    initials: 'MH',
    specialty: 'Orthopedics',
    credentials: 'MBBS, MS (Ortho), FACS',
    experienceYears: 18,
    hospital: 'City Trauma & Spine Care',
    location: 'Chattogram',
    mode: 'In-Person',
    rating: 4.9,
    status: 'available',
    statusLabel: 'Next slot 15:30',
  },
  {
    id: 'dr-sabrina',
    name: 'Dr. Sabrina Chowdhury',
    initials: 'SC',
    specialty: 'Internal Medicine',
    credentials: 'MBBS, FCPS (Medicine)',
    experienceYears: 14,
    hospital: 'Dhaka Care Medical Center',
    location: 'Dhaka Central',
    mode: 'Video Priority',
    rating: 4.9,
    status: 'busy',
    statusLabel: 'In ward rounds',
  },
  {
    id: 'dr-kamrul',
    name: 'Dr. Kamrul Ahsan',
    initials: 'KA',
    specialty: 'Pathology & Diagnostics',
    credentials: 'MBBS, MD (Pathology)',
    experienceYears: 15,
    hospital: 'Central Clinical Diagnostics',
    location: 'Rajshahi',
    mode: 'Clinic & Video',
    rating: 4.8,
    status: 'available',
    statusLabel: 'Reports sync live',
  },
];

export interface SosStep {
  step: string;
  title: string;
  summary: string;
  telemetryTag: string;
  detail: string;
  icon: IconType;
}

export const SOS_STEPS: SosStep[] = [
  {
    step: '01',
    title: 'One-Tap SOS Trigger',
    summary: 'Opens a focused emergency view free of routine menus.',
    telemetryTag: 'Health ID + Allergies Attached',
    detail:
      'Instantly shares your verified blood group, critical allergies, medications, and emergency contacts with dispatch teams.',
    icon: IoPulseOutline,
  },
  {
    step: '02',
    title: 'Live Location Lock',
    summary: 'Streams exact pickup coordinates to regional dispatchers.',
    telemetryTag: 'GPS + Landmark Context',
    detail:
      'Dispatch coordinators view live pickup coordinates alongside the nearest hospitals with open trauma and ICU bays.',
    icon: IoLocationOutline,
  },
  {
    step: '03',
    title: 'Ambulance Dispatch',
    summary: 'Assigns the closest available ambulance with live ETA updates.',
    telemetryTag: 'Driver & Responder Linked',
    detail:
      'Paramedics and ambulance crews receive turn-by-turn routing while families track arrival ETA in real time.',
    icon: IoCarOutline,
  },
  {
    step: '04',
    title: 'Pre-Arrival Hospital Handoff',
    summary: 'Reserves ER intake and alerts blood banks before arrival.',
    telemetryTag: 'Zero Paperwork At Gate',
    detail:
      'Receiving emergency teams review incoming clinical notes and bed requirements before the ambulance reaches the bay.',
    icon: IoBusinessOutline,
  },
];

export type BloodGroup = 'O-' | 'O+' | 'A-' | 'A+' | 'B-' | 'B+' | 'AB-' | 'AB+';

export interface BloodProfile {
  group: BloodGroup;
  donateTo: BloodGroup[];
  receiveFrom: BloodGroup[];
  note: string;
  priority: 'Critical Reserve' | 'High Demand' | 'Balanced';
}

export const BLOOD_COMPATIBILITY: Record<BloodGroup, BloodProfile> = {
  'O-': {
    group: 'O-',
    donateTo: ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
    receiveFrom: ['O-'],
    note: 'Universal red-cell donor — critical for trauma bays before cross-matching completes.',
    priority: 'Critical Reserve',
  },
  'O+': {
    group: 'O+',
    donateTo: ['O+', 'A+', 'B+', 'AB+'],
    receiveFrom: ['O-', 'O+'],
    note: 'Most frequently requested Rh-positive blood type across emergency surgical units.',
    priority: 'High Demand',
  },
  'A-': {
    group: 'A-',
    donateTo: ['A-', 'A+', 'AB-', 'AB+'],
    receiveFrom: ['O-', 'A-'],
    note: 'High-value Rh-negative stock for surgical and obstetric emergencies.',
    priority: 'High Demand',
  },
  'A+': {
    group: 'A+',
    donateTo: ['A+', 'AB+'],
    receiveFrom: ['O-', 'O+', 'A-', 'A+'],
    note: 'Supports A+ and AB+ recipients across oncology and planned surgical procedures.',
    priority: 'Balanced',
  },
  'B-': {
    group: 'B-',
    donateTo: ['B-', 'B+', 'AB-', 'AB+'],
    receiveFrom: ['O-', 'B-'],
    note: 'Rare negative group requiring active regional donor registry alerts.',
    priority: 'Critical Reserve',
  },
  'B+': {
    group: 'B+',
    donateTo: ['B+', 'AB+'],
    receiveFrom: ['O-', 'O+', 'B-', 'B+'],
    note: 'Widely needed across South Asian hospital networks for transfusion care.',
    priority: 'Balanced',
  },
  'AB-': {
    group: 'AB-',
    donateTo: ['AB-', 'AB+'],
    receiveFrom: ['O-', 'A-', 'B-', 'AB-'],
    note: 'Universal plasma donor and rare Rh-negative red-cell profile.',
    priority: 'High Demand',
  },
  'AB+': {
    group: 'AB+',
    donateTo: ['AB+'],
    receiveFrom: ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
    note: 'Universal red-cell recipient; valuable source of universal AB plasma.',
    priority: 'Balanced',
  },
};

export interface AiScenario {
  id: string;
  label: string;
  userPrompt: string;
  assistantReply: string;
  safetyBoundary: string;
  recommendedPathway: { label: string; to: string };
  tags: string[];
}

export const AI_SCENARIOS: AiScenario[] = [
  {
    id: 'cardiac-prep',
    label: 'Prepare for cardiology consult',
    userPrompt:
      'I have mild palpitations after climbing stairs and booked a cardiologist. How should I prepare?',
    assistantReply:
      'I can help organize your visit notes without diagnosing. Bring any recent ECG strips, blood pressure logs, and current medication dosages. Note when episodes start, how long they last, and any dizziness. If you ever experience crushing chest pain, fainting, or shortness of breath at rest, trigger Emergency SOS immediately.',
    safetyBoundary: 'Non-diagnostic preparation • Emergency red-flag escalation active',
    recommendedPathway: {
      label: 'Open Cardiology Directory',
      to: '/app/directory?specialty=Cardiology',
    },
    tags: ['Visit Prep', 'Red-Flag Check', 'Doctor Handoff'],
  },
  {
    id: 'bed-triage',
    label: 'Find ICU / inpatient bed availability',
    userPrompt:
      'My father needs an inpatient bed after an ER discharge referral. Where do I check live capacity?',
    assistantReply:
      'You can view live hospital ward and ICU availability in the Bed Capacity portal, attach your clinician referral note, and submit a bed request directly to the receiving facility desk so admission teams prepare before arrival.',
    safetyBoundary: 'Live facility sync • Verified hospital admission confirmation required',
    recommendedPathway: { label: 'Check Bed Capacity', to: '/app/bed-booking' },
    tags: ['Live Ward Feed', 'Admission Prep', 'Verified Desk'],
  },
  {
    id: 'blood-match',
    label: 'Coordinate urgent O− blood request',
    userPrompt: 'A relative needs two units of O-negative blood ahead of surgery tomorrow morning.',
    assistantReply:
      'Enter the Blood Network portal with the hospital request reference. Authorized blood banks review stock first and notify compatible O− donors nearby while keeping donor identities private until confirmation.',
    safetyBoundary: 'Authorized blood-bank verification • Donor privacy preserved',
    recommendedPathway: { label: 'Open Blood Network', to: '/app/blood-network' },
    tags: ['ABO/Rh Match', 'Blood Bank Alert', 'Donor Privacy'],
  },
];

export interface WorkspaceRole {
  id: string;
  label: string;
  icon: IconType;
  headline: string;
  summary: string;
  capabilities: string[];
  to: string;
  cta: string;
}

export const WORKSPACE_ROLES: WorkspaceRole[] = [
  {
    id: 'citizens',
    label: 'Citizens',
    icon: IoHeartOutline,
    headline: 'Your entire care journey under one portable Health ID.',
    summary:
      'Find BMDC-verified doctors, book clinic or video slots, carry prescriptions and lab reports, support blood or organ donation, and trigger SOS in one tap.',
    capabilities: [
      'Search specialists by hospital, city, specialty & consultation fee',
      'Book appointments & join encrypted HD video consultations',
      'Offline-ready Emergency Health ID card on mobile',
      'Consent-controlled blood donor & organ registry participation',
    ],
    to: '/register',
    cta: 'Create Health ID',
  },
  {
    id: 'doctors',
    label: 'Doctors',
    icon: IoMedicalOutline,
    headline: 'Focused clinical practice without administrative sprawl.',
    summary:
      'Manage weekly clinic and video schedules, review patient histories before consultations, issue digital care plans, and escalate urgent cases cleanly.',
    capabilities: [
      'Flexible clinic & telemedicine slot schedules',
      'Complete patient timeline & prior lab visibility',
      'Encrypted video consultation rooms built in',
      'Direct follow-up messaging with patients under your care',
    ],
    to: '/login',
    cta: 'Enter doctor portal',
  },
  {
    id: 'hospitals',
    label: 'Hospitals',
    icon: IoBusinessOutline,
    headline: 'Real-time beds, outpatient queues, blood & lab coordination.',
    summary:
      'Synchronize ward occupancy, inpatient admissions, outpatient queues, hospital blood banks, and diagnostic lab throughput in one command view.',
    capabilities: [
      'Live ward & ICU bed capacity published to families & dispatchers',
      'Outpatient queue & inpatient admission tracking',
      'Integrated hospital blood bank & pathology lab coordination',
      'Pre-arrival ambulance handoff alerts',
    ],
    to: '/login',
    cta: 'Enter hospital portal',
  },
  {
    id: 'public-health',
    label: 'Public Health & Labs',
    icon: IoStatsChartOutline,
    headline: 'Regional readiness, diagnostic speed & emergency coordination.',
    summary:
      'Accredited laboratories, pharmacies, emergency dispatch centers, and public-health teams coordinate seamlessly with clear clinical oversight.',
    capabilities: [
      'Diagnostic lab & pharmacy fulfillment queues',
      'Emergency dispatch & ambulance fleet routing',
      'Organ authority & blood bank supply oversight',
      'Regional public-health readiness & disease surveillance insights',
    ],
    to: '/login',
    cta: 'Open provider portal',
  },
];

export interface TrustPillar {
  num: string;
  title: string;
  text: string;
  icon: IconType;
}

export const TRUST_PILLARS: TrustPillar[] = [
  {
    num: '01',
    title: 'Verified clinical access',
    text: 'Only verified doctors, hospitals, labs, and responders involved in your care can view relevant records.',
    icon: IoLockClosedOutline,
  },
  {
    num: '02',
    title: 'Private by design',
    text: 'End-to-end encrypted medical histories with strict patient consent and complete access audit trails.',
    icon: IoShieldCheckmarkOutline,
  },
  {
    num: '03',
    title: 'Clinician-first AI',
    text: 'MedSphere AI helps organize symptoms and visit questions—diagnosis and treatment always stay with licensed doctors.',
    icon: IoSparklesOutline,
  },
  {
    num: '04',
    title: 'Emergency pathways',
    text: 'Dedicated one-tap SOS, live location handoff, and urgent blood donor routing built for critical minutes.',
    icon: IoPulseOutline,
  },
];

export const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: 'What is a MedSphere Health ID?',
    a: 'Your MedSphere Health ID (MSH ID) is a single secure identity across the care network. It connects doctor discovery, appointments, video consultations, medical records, bed requests, and your offline emergency medical card.',
  },
  {
    q: 'Does the AI assistant diagnose conditions or prescribe medication?',
    a: 'No. MedSphere AI provides safety-focused care navigation and helps organize your symptoms and questions before seeing a doctor. Diagnosis, prescriptions, and treatment decisions always remain with licensed healthcare professionals.',
  },
  {
    q: 'How is patient privacy protected across hospitals and labs?',
    a: 'Every medical record is encrypted and protected by strict clinical permissions. Only verified clinicians, diagnostic labs, or emergency responders directly authorized within your active care workflow can access relevant information.',
  },
  {
    q: 'Does Emergency SOS replace calling local emergency numbers?',
    a: 'No. MedSphere Emergency SOS accelerates digital location sharing, Health ID handoff, and hospital bed readiness, but in any life-threatening emergency you should always call local emergency services immediately.',
  },
  {
    q: 'How do doctors, hospitals, and blood banks join the platform?',
    a: 'Healthcare professionals and institutions sign in through the provider portal where dedicated clinical workspaces—spanning doctor schedules, hospital beds, laboratories, pharmacies, and blood banks—are activated after credential verification.',
  },
  {
    q: 'Does my Emergency Health ID work if my mobile connection drops?',
    a: 'Yes. Essential emergency medical fields—your Health ID, blood group, critical allergies, chronic conditions, and emergency contacts—are cached locally for offline viewing and SMS SOS fallback.',
  },
];
