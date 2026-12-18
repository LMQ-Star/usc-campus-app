export type WeekType = 'all' | 'odd' | 'even';

export interface Course {
  id: string;
  name: string;
  teacher: string;
  location: string;
  weekday: number; // 1 (Mon) .. 7 (Sun)
  startSection: number; // 1 .. 10
  span: number;
  startWeek: number;
  endWeek: number;
  weekType: WeekType;
  weeks?: number[];
  color: string;
}

export interface GradeItem {
  id: string;
  name: string;
  credit: number;
  score: number;
  term: string;
}

export interface PickupCode {
  id: string;
  carrier: string;
  code: string;
  station: string;
  createdAt: string;
  picked: boolean;
}

export type DeadlineSource = '学习通' | '知到' | '实验报告' | '其他';

export interface DeadlineTask {
  id: string;
  title: string;
  source: DeadlineSource;
  dueAt: string;
  dueAtMs?: number;
  kind?: 'homework' | 'exam';
  done: boolean;
}

export interface SecondClassCredit {
  id: string;
  moduleName: string;
  current: number;
  target: number;
}

export interface Life798Device {
  id: string;
  name: string;
  status: number;
  location: string;
}

export interface Life798Config {
  gateway: string;
  token: string;
  uid: string;
  phone: string;
  deviceId: string;
  deviceName: string;
  signSalt: string;
  appSignSalt: string;
  miniSignSalt: string;
  cid: string;
}

export interface LaundryMachine {
  id: string;
  deviceNo: string;
  name: string;
  free: boolean;
  statusName: string;
  tipMessage: string;
  remainMin: number;
}

export interface EmptyClassroom {
  id: string;
  roomName: string;
  building: string;
  seats: number;
  free: boolean;
}

export interface LibraryAreaSeat {
  id: string;
  areaName: string;
  freeSeats: number;
  totalSeats: number;
}

export interface EndpointConfig {
  jwzxBaseUrl: string;
  casUrl: string;
  life798: Life798Config;
  electricityUrl: string;
  laundryUrl: string;
  laundryToken: string;
  laundryRoomFid: string;
  librarySeatUrl: string;
  librarySeatToken: string;
  wifiPortalUrl: string;
  proxyUrl: string;
  proxyKey: string;
  dormRoom: string;
}

export interface ExamItem {
  id: string;
  courseName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  location: string;
  seat: string;
}

export interface CampusRunState {
  completedKm: number;
  targetKm: number;
  completedCount: number;
  targetCount: number;
}

export interface AppState {
  semesterStartDate: string; // YYYY-MM-DD (Monday of Week 1)
  currentWeek: number;
  courses: Course[];
  grades: GradeItem[];
  exams: ExamItem[];
  campusRun: CampusRunState;
  pickups: PickupCode[];
  deadlines: DeadlineTask[];
  secondClass: SecondClassCredit[];
  electricityKwh: number;
  electricityBalance: number;
  life798Balance: number;
  activeLaundry: { label: string; endAt: number } | null;
  activeWater: { startedAt: number } | null;
  endpoints: EndpointConfig;
}
