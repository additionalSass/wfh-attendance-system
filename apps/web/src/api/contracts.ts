// Verified against the Gateway, Workforce input validators and Attendance SQL projections.
export type Zone = "Asia/Jakarta" | "Asia/Makassar" | "Asia/Jayapura";
export type Role = "EMPLOYEE" | "HR_ADMIN";
export interface Employee {
  id: number;
  employeeNumber: string;
  fullName: string;
  email: string;
  departmentId: number;
  role: Role;
  isActive: boolean;
  workTimezone: Zone;
  createdAt: string;
  updatedAt: string;
}
export type EmployeeInput = Pick<
  Employee,
  "employeeNumber" | "fullName" | "email" | "departmentId" | "workTimezone"
>;
export interface Department {
  id: number;
  code: string;
  name: string;
}
export interface Page<T> {
  items: T[];
  nextAfterId: number | null;
}
export interface LocationLog {
  source: "BROWSER" | "IP" | "NONE";
  status: string;
  address: string | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  capturedAt?: string | null;
  geocodeStatus?: string;
  provider?: string | null;
}
export interface Shift {
  id: number | null;
  employeeId: number;
  workDate: string;
  assignmentId: number;
  policyVersionId: number;
  departmentId?: number;
  workTimezone: Zone;
  graceMinutes: number;
  plannedStartUtc: string;
  plannedEndUtc: string;
  status: "NOT_CHECKED_IN" | "CHECKED_IN" | "COMPLETED";
  checkedInAt: string | null;
  checkedOutAt: string | null;
  punctuality: "ON_TIME" | "LATE" | null;
  elapsedMicroseconds: string | null;
  checkedInLocation: LocationLog | null;
  checkedOutLocation: LocationLog | null;
  employee?: Pick<
    Employee,
    "id" | "fullName" | "employeeNumber" | "isActive"
  > | null;
}
export interface Evidence {
  id: number;
  sessionId: number;
  employeeId: number;
  eventType: "CHECK_IN" | "CHECK_OUT";
  submittedAt: string;
  location: LocationLog;
  source: "CAMERA" | "MANUAL";
  validationState: "PENDING" | "PASSED" | "FAILED";
  storageState: "STAGED" | "STORED" | "PURGED";
  expiresAt: string;
  mediaType: string;
  byteSize: number;
  width: number;
  height: number;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED" | null;
  reviewerEmployeeId: number | null;
  decidedAt: string | null;
  reason: string | null;
  employee?: Shift["employee"];
}
export type SessionDetail = Shift & { id: number; events: Evidence[] };
export interface Receipt {
  eventId: number;
  sessionId: number;
  eventType: "CHECK_IN" | "CHECK_OUT";
  submittedAt: string;
}
export interface Review {
  eventId: number;
  reviewerEmployeeId: number;
  decision: "APPROVED" | "REJECTED";
  reason: string;
  decidedAt: string;
}
export interface Audit {
  id: number;
  actorEmployeeId: number;
  action: "PHOTO_ACCESSED" | "REVIEW_DECIDED";
  recordedAt: string;
}
export interface Policy {
  id: number;
  code: string;
  version: number;
  localStart: string;
  localEnd: string;
  endDayOffset: number;
  graceMinutes: number;
}
export interface Assignment extends Omit<Policy, "code" | "version" | "id"> {
  id: number;
  assignmentId: number;
  employeeId: number;
  policyVersionId: number;
  workTimezone: Zone;
  effectiveFrom: string;
  effectiveUntil: string | null;
}
export type AssignmentTimezone = Pick<
  Assignment,
  "id" | "assignmentId" | "workTimezone" | "effectiveFrom" | "effectiveUntil"
>;
