export type UserRole = string; // Changed from union to string to support dynamic roles
export type AccountStatus = "Active" | "Inactive" | "Suspended" | "Pending Verification";
export type EmploymentStatus = "Active" | "Inactive";
export type AttendanceStatus = "Present" | "Absent" | "Late" | "On Leave" | "Half Day" | "Other";
export type LeaveStatus = "Active" | "Completed" | "Cancelled";

export type DataScope = "own" | "team" | "all";

export interface ActionPermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
  export: boolean;
  print: boolean;
  manage: boolean;
}

export interface ModulePermission {
  enabled: boolean;
  actions: ActionPermissions;
  submenus: { [submenuId: string]: boolean };
  submenuActions?: { [submenuId: string]: Partial<ActionPermissions> };
  dataScope?: DataScope;
}

export interface ModulePermissionOverride {
  enabled?: boolean;
  actions?: Partial<ActionPermissions>;
  submenus?: { [submenuId: string]: boolean };
  submenuActions?: { [submenuId: string]: Partial<ActionPermissions> };
  dataScope?: DataScope;
}

export interface RolePermissions {
  id: string; // Document ID (usually same as roleId)
  roleId: string; // Reference to SystemRole.id
  modulePermissions: { [moduleId: string]: ModulePermission };
  essMigrated?: boolean;
  essCapabilitiesVersion?: number;
  updatedBy: string;
  updatedAt: string;
}

export interface SystemRole {
  id: string;
  name: string;
  description: string;
  status: "Active" | "Inactive";
  isSystem?: boolean; // True for default roles like Administrator
  createdDate: string;
  updatedDate: string;
}

export interface User {
  id: string;
  fullName: string;
  email: string;
  password?: string;
  role: UserRole;
  status: AccountStatus;
  employeeId?: string; // Optional reference linking system user to Employee Master
  permissionOverrides?: { [moduleId: string]: ModulePermissionOverride };
  createdDate: string;
  lastLogin?: string;
  emailVerified?: boolean;
}

export type ESSDocumentCategory =
  | "Employment Contract"
  | "Appointment Letter"
  | "Promotion Letter"
  | "Transfer Letter"
  | "Salary Adjustment Letter"
  | "Confirmation Letter"
  | "Promotion & Transfer Letter"
  | "Other Personal HR Document";

export interface DriveAssociation {
  id: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  webViewLink: string;
  targetType: "Employee" | "Department";
  targetId: string;
  documentCategory?: ESSDocumentCategory;
  ownerUid?: string;
  associatedBy: string;
  associatedDate: string;
}

export type HRRequestType =
  | "profile_update"
  | "attendance_correction"
  | "letter_request"
  | "medical_reimbursement"
  | "training_request"
  | "general_hr";
export type HRRequestStatus = "Pending" | "Approved" | "Rejected" | "Cancelled";

export interface HRRequestApprovalStep {
  action: string;
  actor: string;
  actorName?: string;
  actorRole?: string;
  timestamp: string;
  status: HRRequestStatus | string;
  comments?: string;
}

export interface HRRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  departmentId?: string;
  ownerUid?: string;
  requestType: HRRequestType;
  category: string;
  subject: string;
  description: string;
  proposedProfileChanges?: {
    phoneNumber?: string;
    altPhoneNumber?: string;
    address?: string;
  };
  attendanceCorrection?: {
    date: string;
    requestedStatus?: AttendanceStatus;
    requestedCheckIn?: string;
    requestedCheckOut?: string;
  };
  letterRequest?: {
    letterType: string;
    purpose?: string;
    addressedTo?: string;
  };
  medicalReimbursement?: {
    beneficiaryType: "Employee" | "Family Member";
    familyMemberId?: string;
    beneficiaryName?: string;
    relationship?: "Self" | RelationshipType;
    medicalService: string;
    facilityName: string;
    expenseDate: string;
    invoiceNumber: string;
    amountETB: number;
    supportingDocumentUrl?: string;
  };
  trainingRequest?: {
    courseTitle: string;
    provider?: string;
    preferredDate?: string;
    estimatedCostETB?: number;
    trainingMode?: "In-Person" | "Online" | "Hybrid" | "Certification";
    justification?: string;
  };
  status: HRRequestStatus;
  submittedDate: string;
  updatedDate: string;
  reviewedBy?: string;
  reviewedDate?: string;
  reviewComments?: string;
  approvalHistory?: HRRequestApprovalStep[];
}

export type NotificationCategory = "personal" | "announcement";

export interface EmployeeNotification {
  id: string;
  category: NotificationCategory;
  recipientEmployeeId?: string;
  recipientEmail?: string;
  ownerUid?: string;
  title: string;
  message: string;
  module?: string;
  relatedRecordId?: string;
  isRead?: boolean;
  readByUserIds?: string[];
  createdBy: string;
  createdDate: string;
}

export interface Department {
  id: string; // Same as code, or auto-id
  name: string;
  code: string;
  description: string;
  status: "Active" | "Inactive";
  headEmployeeId?: string; // Optional reference to Employee Master for Department Head
  parentDepartmentId?: string; // Optional reference to Department Admin for Parent Department
  createdDate: string;
  updatedDate: string;
}

export interface EducationRecord {
  id: string;
  qualification: string;
  fieldOfStudy: string;
  institution: string;
  graduationYear: string;
  gradeOrHonors?: string;
}

export interface EmergencyContact {
  id: string;
  fullName: string;
  relationship: string;
  phoneNumber: string;
  altPhoneNumber?: string;
  address?: string;
  isPrimary?: boolean;
}

export interface EmploymentHistoryItem {
  id: string;
  title: string;
  departmentOrOrganization: string;
  startDate: string;
  endDate?: string;
  remarks?: string;
}

export interface Employee {
  employeeId: string; // Unique
  firstName: string;
  middleName: string;
  lastName: string;
  fullName: string;
  gender: "Male" | "Female";
  dob: string; // YYYY-MM-DD
  email: string;
  phoneNumber: string;
  altPhoneNumber?: string;
  address: string;
  departmentId: string; // references Department.id
  position: string; // Job title
  employmentType: "Permanent" | "Contract" | "Temporary" | "Intern";
  hireDate: string; // YYYY-MM-DD
  status: EmploymentStatus;
  category?: string;
  photoUrl?: string;
  reportingManager?: string;
  reportingManagerId?: string;
  education?: EducationRecord[];
  emergencyContacts?: EmergencyContact[];
  employmentHistory?: EmploymentHistoryItem[];
  uid?: string | null;
  emailLower?: string;
  accountStatus?: AccountStatus;
  role?: UserRole;
  accountLinkedAt?: string;
  accountLinkedBy?: string;
  createdDate: string;
  createdBy: string;
  updatedDate: string;
  updatedBy: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string; // references Employee.employeeId
  employeeEmail?: string;
  ownerUid?: string;
  date: string; // YYYY-MM-DD
  checkInTime: string; // HH:MM
  checkOutTime: string; // HH:MM
  status: AttendanceStatus;
  workingHours: number;
  overtimeHours?: number;
  lateStatus: "Yes" | "No";
  remarks: string;
  recordedBy: string; // Name/Email of HR Officer/Admin
  createdDate: string;
  updatedDate: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export type LeaveApprovalStatus = "Pending" | "Approved" | "Rejected";

export interface LeaveRecord {
  id: string;
  leaveRefNo?: string;
  employeeId: string; // references Employee.employeeId
  employeeName?: string;
  employeeEmail?: string;
  departmentId?: string;
  departmentName?: string;
  ownerUid?: string;
  leaveType: string;
  leaveYear?: string; // e.g. "2026"
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  daysCount: number;
  isHalfDay?: boolean;
  halfDayPeriod?: "Morning" | "Afternoon";
  manualDaysOverride?: boolean;
  daysOverrideReason?: string;
  daysOverrideApprovedBy?: string;
  reason: string;
  status: LeaveStatus;
  approvalStatus?: LeaveApprovalStatus;
  approvalReference?: string;
  approvedBy?: string;
  approvedDate?: string;
  rejectionReason?: string;
  remarks: string;
  supportingDocumentUrl?: string;
  recordedBy: string;
  createdDate: string;
  updatedDate: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface LeaveTypeConfig {
  id: string;
  name: string;
  code: string;
  description: string;
  annualEntitlement: number;
  isPaid: boolean;
  accrualRule: "Annual" | "Monthly" | "Immediate";
  carryForwardEligible: boolean;
  maxCarryForwardDays: number;
  expirationPeriodMonths: number; // 0 = never, 6, 12, 24
  requiresSupportingDocument: boolean;
  status: "Active" | "Inactive";
}

export interface LeaveYearConfig {
  id: string;
  yearName: string; // e.g. "2026"
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isCustomYear: boolean;
  workingDays: string[]; // e.g. ["Mon", "Tue", "Wed", "Thu", "Fri"]
  status: "Active" | "Closed" | "Archived";
  processedYearEnd?: boolean;
  processedDate?: string;
  processedBy?: string;
}

export type OpeningBalanceInterpretation = "excludes_carry_over" | "includes_carry_over";

export interface LeaveEntitlement {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeEmail?: string;
  departmentId?: string;
  ownerUid?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveYear: string;
  openingBalance: number;
  annualEntitlement: number;
  openingIncludesCarryOver?: boolean;
  importedLeaveTaken?: number;
  importedAdditionalCredits?: number;
  importedLeaveAdjustments?: number;
  importedRemainingBalance?: number;
  approvalReference?: string;
  remarks?: string;
  importBatchId?: string;
  source?: "Policy" | "Manual" | "CSV Import";
  recordedBy?: string;
  createdDate?: string;
  updatedDate: string;
}

export interface EmployeeLeaveBalance {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeEmail?: string;
  departmentId?: string;
  departmentName?: string;
  ownerUid?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveYear: string; // e.g. "2026"
  openingBalance: number;
  openingIncludesCarryOver?: boolean;
  annualEntitlement: number;
  carriedForwardBalance: number;
  additionalCredits?: number;
  totalAvailableLeave?: number;
  leaveUtilized: number;
  leaveAdjustments?: number;
  expiredLeave: number;
  remainingBalance: number;
  sourceLeaveYear?: string;
  expirationDate?: string;
  carryOverRemaining?: number;
  upcomingExpiringDays?: number;
  importBatchId?: string;
  lastUpdated: string;
}

export type LeaveAdjustmentType =
  | "Credit"
  | "Debit"
  | "Correction"
  | "Carry-Over"
  | "Expiry / Forfeiture"
  | "Manual Adjustment"
  | "Year-End Carry Forward"
  | "Expiration"
  | "System Reset";

export interface LeaveBalanceAdjustment {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeEmail?: string;
  ownerUid?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveYear: string;
  adjustmentType: LeaveAdjustmentType;
  amount: number; // positive or negative depending on type
  previousRemaining: number;
  newRemaining: number;
  reason: string;
  referenceDocument?: string;
  importBatchId?: string;
  performedBy: string;
  recordedBy?: string;
  dateRecorded?: string;
  timestamp: string;
}

export interface LeaveCarryOverRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  departmentId?: string;
  departmentName?: string;
  ownerUid?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  sourceLeaveYear: string;
  destinationLeaveYear: string;
  unusedPreviousBalance: number;
  maxPolicyLimit: number;
  carryOverAmount: number;
  expiredAmount: number;
  expirationDate?: string;
  approvalReference?: string;
  importBatchId?: string;
  status: "Approved" | "Expired" | "Cancelled";
  recordedDate: string;
  recordedBy: string;
  remarks?: string;
}

export type LeaveReconciliationIssueType =
  | "NEGATIVE_BALANCE"
  | "DUPLICATE_OR_OVERLAPPING_LEAVE"
  | "MISSING_ENTITLEMENT"
  | "INVALID_CARRY_OVER"
  | "EXCEEDS_AVAILABLE_BALANCE"
  | "INVALID_DATES"
  | "SNAPSHOT_MISMATCH";

export interface LeaveReconciliationIssue {
  id: string;
  severity: "High" | "Medium" | "Low";
  issueType: LeaveReconciliationIssueType;
  employeeId: string;
  employeeName: string;
  departmentName?: string;
  leaveTypeName: string;
  leaveYear: string;
  recordId?: string;
  description: string;
  expectedValue?: string | number;
  actualValue?: string | number;
}

export interface LeaveImportLog {
  id: string;
  importBatchId: string;
  filename: string;
  importedBy: string;
  importedDate: string;
  openingBalanceInterpretation: OpeningBalanceInterpretation;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  existingRecords: number;
  successfulRecords: number;
  updatedRecords: number;
  skippedRecords: number;
  failedRecords: number;
  yearsCovered: string[];
  status: "Completed" | "Completed with Skips" | "Failed";
  remarks?: string;
}

export interface YearEndProcessingRecord {
  id: string;
  fromYear: string;
  toYear: string;
  processedDate: string;
  processedBy: string;
  totalEmployeesProcessed: number;
  totalCarriedForwardDays: number;
  totalExpiredDays: number;
  details: {
    employeeId: string;
    employeeName: string;
    departmentName: string;
    leaveType: string;
    prevOpening: number;
    entitlement: number;
    utilized: number;
    unused: number;
    eligibleCarryForward: number;
    expired: number;
    newOpening: number;
  }[];
}

export interface PublicHoliday {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
}

export interface BrandingConfig {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
}

export interface CompanyProfile {
  displayName: string;
  legalName: string;
  shortName: string;
  logoUrl: string; // base64 or empty
  email: string;
  phoneNumber: string;
  website: string;
  address: string;
  city: string;
  country: string;
  description: string;
}

export interface EmailNotificationToggles {
  authAlerts: boolean;
  employeeEvents: boolean;
  leaveWorkflow: boolean;
  payrollPayslips: boolean;
  securityAlerts: boolean;
}

export interface EmailSettingsConfig {
  enableEmployeeEmails: boolean;
  provider: string; // "Microsoft 365 Exchange Online"
  mailboxType: string; // "Shared Mailbox"
  smtpHost: string; // "smtp.office365.com"
  smtpPort: number; // 587
  encryption: string; // "STARTTLS (TLS 1.2+)"
  authMechanism: string; // "OAuth 2.0 (XOAUTH2)"
  authFlow: string; // "Microsoft Entra ID Client Credentials Flow"
  smtpSenderEmail: string; // "tilahun_hr_officer@ethiopianre.com"
  smtpSenderName: string; // "Ethiopian Reinsurance HRMS"
  smtpUser?: string;
  useTlsSsl: boolean;
  m365TenantId?: string;
  m365ClientId?: string;
  m365ClientSecretConfigured?: boolean;
  m365ConnectionStatus: "Pending Entra ID Administrator Setup" | "Connected" | "Error" | "Not Configured";
  lastTestTimestamp?: string;
  lastTestResult?: string;
  notificationToggles?: EmailNotificationToggles;
  updatedBy?: string;
  updatedDate?: string;
}

export interface EmailActivityLog {
  id: string;
  recipientEmployeeId?: string;
  recipientEmail: string;
  senderEmail?: string;
  subject: string;
  sendingModule: string; // Notification category / module
  dateTime: string;
  deliveryStatus: "Pending" | "Processing" | "Sent" | "Failed" | "Retrying" | "Blocked – Email Sending Disabled";
  failureReason?: string;
  relatedRecordId?: string;
  retryCount?: number;
  triggeredBy: string;
}

export interface EmailTemplate {
  id: string;
  name: string;
  code: string;
  category: "Authentication" | "Employee Management" | "Leave Management" | "Payroll" | "Administration";
  subject: string;
  description: string;
  bodyHtml: string;
  updatedAt: string;
}

export interface InsurancePlanPolicy {
  id: string;
  name: string;
  provider: string;
  coverageAmountETB: number;
  description: string;
  eligibility: string;
}

export interface WelfareBenefitPolicy {
  id: string;
  name: string;
  category: string;
  entitlement: string;
  description: string;
}

export interface BenefitsPolicyConfig {
  insurancePlans: InsurancePlanPolicy[];
  welfareBenefits: WelfareBenefitPolicy[];
}

export interface CompanyConfig {
  profile: CompanyProfile;
  branding: BrandingConfig;
  leaveAllocations: { [leaveType: string]: number };
  leaveTypesConfig?: LeaveTypeConfig[];
  leaveYearConfig?: LeaveYearConfig;
  medicalPolicyConfig?: MedicalPolicyConfig;
  benefitsPolicyConfig?: BenefitsPolicyConfig;
  emailSettings?: EmailSettingsConfig;
  emailTemplates?: EmailTemplate[];
}

export type RelationshipType = "Spouse" | "Child" | "Parent" | "Dependent" | "Other";

export interface FamilyMember {
  id: string;
  employeeId: string; // references Employee.employeeId
  employeeEmail?: string;
  ownerUid?: string;
  fullName: string;
  relationship: RelationshipType;
  gender: "Male" | "Female";
  dob: string; // YYYY-MM-DD
  phoneNumber?: string;
  medicalEligibility: boolean;
  status: "Active" | "Inactive";
  createdDate: string;
  updatedDate: string;
}

export type MedicalClaimStatus = "Pending" | "Approved" | "Paid" | "Rejected";

export interface MedicalExpense {
  id: string;
  employeeId: string; // references Employee.employeeId
  employeeEmail?: string;
  ownerUid?: string;
  employeeName: string;
  beneficiaryType: "Employee" | "Family Member";
  familyMemberId?: string; // references FamilyMember.id if Family Member
  beneficiaryName: string;
  relationship: "Self" | RelationshipType;
  medicalService: string; // Description of medical service or expense
  facilityName: string; // Hospital or clinic name
  expenseDate: string; // YYYY-MM-DD
  invoiceNumber: string;
  amountETB: number;
  supportingDocumentUrl?: string;
  status?: MedicalClaimStatus;
  hrRequestId?: string;
  reviewedBy?: string;
  reviewedDate?: string;
  remarks?: string;
  recordedBy: string;
  createdDate: string;
  updatedDate: string;
}

export interface MedicalPolicyConfig {
  defaultFamilyAllocationETB: number; // Default 100,000 ETB aggregate allocation per employee
  employeeAllocationUnlimited: boolean; // true
  requiresInvoiceNumber: boolean;
  currencySymbol: string; // "ETB"
  updatedBy?: string;
  updatedDate?: string;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  userId: string;
  userEmail: string;
  userRole: string;
  module: string;
  action: string;
  recordEntity: string;
  details: string;
}

// ==========================================
// PAYROLL MANAGEMENT MODULE TYPES
// ==========================================

export type ComponentType = "Earning" | "Deduction";
export type CalculationMethod = "Fixed Amount" | "Percentage" | "Formula-Based" | "Based on Basic Salary";
export type PayrollPeriodStatus = "Open" | "Calculated" | "Submitted" | "Approved" | "Closed" | "Locked";
export type ApprovalStatus = "Draft" | "Calculated" | "Submitted" | "Approved" | "Rejected" | "Reopened";

export interface SalaryComponent {
  id: string;
  name: string; // e.g. "Basic Salary", "Position Allowance", "Transport Allowance"
  code: string; // e.g. "BS", "PA", "TA", "PIT", "PEN_EE"
  type: ComponentType;
  calculationMethod: CalculationMethod;
  calculationValue: number; // default rate or amount
  isTaxable: boolean;
  isPensionable: boolean;
  taxExemptLimitETB?: number; // max tax exempt portion in ETB
  effectiveDate: string; // YYYY-MM-DD
  status: "Active" | "Inactive";
  description: string;
  isSystemDefault?: boolean;
}

export interface TaxBracket {
  id: string;
  minIncome: number;
  maxIncome: number | null; // null for upper threshold (> 10,900 ETB)
  taxRate: number; // e.g. 0, 0.10, 0.15, 0.20, 0.25, 0.30, 0.35
  deductionETB: number; // Tax formula deduction offset in ETB
}

export interface TaxConfiguration {
  id: string;
  taxBrackets: TaxBracket[];
  employeePensionRate: number; // 0.07 (7%)
  employerPensionRate: number; // 0.11 (11%)
  transportTaxExemptLimit: number; // 2200 ETB or max threshold
  effectiveDate: string;
  status: "Active" | "Historical";
  updatedBy: string;
  updatedDate: string;
}

export interface PayrollPeriod {
  id: string;
  periodName: string; // e.g. "January 2026"
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  paymentDate: string; // YYYY-MM-DD
  status: PayrollPeriodStatus;
  createdBy: string;
  createdDate: string;
  approvedBy?: string;
  approvedDate?: string;
  approvalComments?: string;
}

export interface SalaryRevision {
  id: string;
  basicSalary: number;
  positionAllowance: number;
  effectiveDate: string;
  reason: string;
  updatedBy: string;
  updatedDate: string;
  adjustmentRequestId?: string;
  adjustmentType?: SalaryAdjustmentType;
  previousBasicSalary?: number;
  newBasicSalary?: number;
  salaryDifference?: number;
  percentageChange?: number | null;
  approvedBy?: string;
  approvalDate?: string;
  processingDate?: string;
  appliedBy?: string;
  status?: "Applied" | "Manual Update";
}

export type SalaryAdjustmentType =
  | "Annual Increment"
  | "Promotion Adjustment"
  | "Market Adjustment"
  | "Allowance Revision"
  | "Merit Increase"
  | "Correction"
  | "Other";

export type SalaryAdjustmentStatus =
  | "Draft"
  | "Submitted"
  | "Pending Approval"
  | "Approved"
  | "Rejected"
  | "Cancelled";

export type SalaryAdjustmentApplicationStatus =
  | "Not Applicable"
  | "Scheduled"
  | "Applied"
  | "Failed";

export interface SalaryAdjustmentApprovalStep {
  action: string;
  actor: string;
  actorName?: string;
  actorRole?: string;
  timestamp: string;
  status: string;
  comments?: string;
}

export interface SalaryAdjustmentDocument {
  id: string;
  fileName: string;
  fileUrl: string;
  storagePath?: string;
  uploadedBy: string;
  uploadedDate: string;
}

export interface SalaryAdjustmentRequest {
  id: string;
  requestRefNo: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  departmentId: string;
  departmentName: string;
  position: string;
  adjustmentType: SalaryAdjustmentType;
  currentBasicSalary: number;
  proposedBasicSalary: number;
  salaryDifference: number;
  percentageChange: number | null;
  effectiveDate: string; // YYYY-MM-DD
  reason: string;
  status: SalaryAdjustmentStatus;
  applicationStatus: SalaryAdjustmentApplicationStatus;
  requestedBy: string;
  requestedByName: string;
  requestedByUid?: string;
  requestedDate: string;
  submittedDate?: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedByUid?: string;
  approvalDate?: string;
  approvalComments?: string;
  rejectedBy?: string;
  rejectedByName?: string;
  rejectedDate?: string;
  rejectionReason?: string;
  appliedDate?: string;
  salaryRevisionId?: string;
  notificationId?: string;
  processingError?: string | null;
  supportingDocuments?: SalaryAdjustmentDocument[];
  approvalHistory?: SalaryAdjustmentApprovalStep[];
  updatedBy: string;
  updatedDate: string;
}

export interface PayslipAccessLog {
  id: string;
  employeeId: string;
  userId: string;
  userEmail: string;
  action: "View Payslip" | "Download Payslip" | "Print Payslip" | "View Approved Salary Record";
  referenceId: string;
  referenceLabel: string;
  timestamp: string;
}

export interface EmployeeSalaryStructure {
  id: string;
  employeeId: string; // references Employee.employeeId
  basicSalary: number;
  salaryGrade?: string;
  positionAllowance: number;
  transportAllowance: number;
  housingAllowance: number;
  responsibilityAllowance: number;
  telephoneAllowance: number;
  overtimeAmount: number;
  otherEarnings: number;
  recurringDeductions: { [componentCode: string]: number }; // Loan, Other Deductions, etc.
  isPensionEligible: boolean;
  effectiveDate: string;
  updatedBy: string;
  updatedDate: string;
  revisionHistory?: SalaryRevision[];
}

export interface PayrollRecord {
  id: string;
  payrollPeriodId: string;
  payrollPeriodName: string;
  employeeId: string;
  employeeName: string;
  departmentId: string;
  departmentName: string;
  position: string;
  basicSalary: number;
  positionAllowance: number;
  transportAllowance: number;
  housingAllowance: number;
  responsibilityAllowance: number;
  telephoneAllowance: number;
  overtime: number;
  otherEarnings: number;
  grossSalary: number;
  taxableEarnings: number;
  taxExemptEarnings: number;
  incomeTax: number;
  employeePension: number;
  loanDeduction: number;
  otherDeductions: number;
  totalDeductions: number;
  netSalary: number;
  employerPension: number; // Calculated separately, NOT deducted from employee net salary
  status: PayrollPeriodStatus;
  isImported?: boolean;
  calculatedDate: string;
  calculatedBy: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface Payslip {
  id: string;
  payslipRefNo: string;
  payrollPeriodId: string;
  payrollPeriodName: string;
  employeeId: string;
  employeeName: string;
  department: string;
  position: string;
  paymentDate: string;
  grossSalary: number;
  totalDeductions: number;
  netSalary: number;
  employerPension: number;
  earningsBreakdown: { name: string; amount: number }[];
  deductionsBreakdown: { name: string; amount: number }[];
  generatedDate: string;
  generatedBy: string;
}

export interface PayslipDistributionLog {
  id: string;
  employeeId: string;
  employeeName: string;
  recipientEmail: string;
  payrollPeriodId: string;
  payrollPeriodName: string;
  sendingDate: string;
  deliveryStatus: "Sent" | "Failed" | "Pending";
  errorDetails?: string;
  sentBy: string;
}

export interface PayrollApproval {
  id: string;
  payrollPeriodId: string;
  periodName: string;
  submittedBy: string;
  submittedDate: string;
  totalEmployees: number;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  totalEmployerPension: number;
  status: ApprovalStatus;
  actionBy?: string;
  actionDate?: string;
  comments?: string;
}

export interface PayrollImportError {
  rowNumber: number;
  employeeId: string;
  errorMessage: string;
}

export interface PayrollImportLog {
  id: string;
  filename: string;
  importMode: "Salary Structure" | "Monthly Payroll";
  payrollPeriod: string;
  totalRows: number;
  successfulRows: number;
  skippedRows: number;
  failedRows: number;
  timestamp: string;
  importedBy: string;
  errors: PayrollImportError[];
}

export interface PayrollSettings {
  id: string;
  companyName: string;
  currency: string;
  autoEmailPayslipsOnApproval: boolean;
  updatedBy: string;
  updatedDate: string;
}

// ==========================================
// TRAINING, PERFORMANCE & EMPLOYEE BENEFITS
// ==========================================

export type TrainingStatus = "Scheduled" | "In Progress" | "Completed" | "Cancelled";

export interface TrainingRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  ownerUid?: string;
  courseTitle: string;
  provider: string;
  category: "Technical" | "Leadership" | "Compliance" | "Reinsurance" | "Professional Certification" | "Other";
  mode: "In-Person" | "Online" | "Hybrid" | "Certification";
  startDate: string;
  endDate: string;
  durationHours: number;
  status: TrainingStatus;
  certificateTitle?: string;
  certificateNumber?: string;
  certificateUrl?: string;
  certificateIssuedDate?: string;
  certificateExpiryDate?: string;
  hrRequestId?: string;
  remarks?: string;
  recordedBy: string;
  createdDate: string;
  updatedDate: string;
}

export interface PerformanceEvaluation {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  ownerUid?: string;
  reviewPeriod: string; // e.g. "FY 2025/2026 Mid-Year"
  evaluationDate: string;
  reviewerName: string;
  reviewerRole?: string;
  overallScore: number; // out of 5 or 100
  maxScore: number; // e.g. 5 or 100
  ratingLabel: "Outstanding" | "Exceeds Expectations" | "Meets Expectations" | "Needs Improvement" | "Unsatisfactory";
  keyStrengths: string;
  areasForImprovement?: string;
  developmentPlanTitle?: string;
  developmentGoals?: string[];
  developmentTargetDate?: string;
  developmentStatus?: "Not Started" | "In Progress" | "Completed";
  employeeComments?: string;
  status: "Draft" | "Published" | "Acknowledged";
  recordedBy: string;
  createdDate: string;
  updatedDate: string;
}

export interface EmployeeBenefit {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  ownerUid?: string;
  benefitCategory: "Insurance" | "Medical" | "Welfare" | "Allowance" | "Other";
  benefitName: string;
  provider?: string;
  policyNumber?: string;
  coverageTier?: string;
  coverageAmountETB?: number;
  entitlementSummary: string;
  effectiveDate: string;
  expiryDate?: string;
  status: "Active" | "Pending" | "Expired" | "Inactive";
  remarks?: string;
  recordedBy: string;
  createdDate: string;
  updatedDate: string;
}
