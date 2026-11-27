import { 
  User, Department, Employee, AttendanceRecord, LeaveRecord, 
  LeaveEntitlement, EmployeeLeaveBalance, LeaveCarryOverRecord, LeaveBalanceAdjustment, LeaveImportLog,
  PublicHoliday, CompanyConfig, ActivityLog, FamilyMember, MedicalExpense,
  SalaryComponent, TaxConfiguration, PayrollPeriod, EmployeeSalaryStructure,
  PayrollRecord, Payslip, PayslipDistributionLog, PayrollApproval, PayrollImportLog, PayrollSettings,
  EmailActivityLog, SystemRole, RolePermissions, HRRequest, EmployeeNotification, DriveAssociation,
  SalaryAdjustmentRequest, TrainingRecord, PerformanceEvaluation, EmployeeBenefit
} from "./types";
import { 
  DEFAULT_USERS, DEFAULT_DEPARTMENTS, DEFAULT_EMPLOYEES, 
  DEFAULT_HOLIDAYS, DEFAULT_ATTENDANCE, DEFAULT_LEAVES, 
  DEFAULT_COMPANY_CONFIG, DEFAULT_ACTIVITY_LOGS, DEFAULT_FAMILY_MEMBERS, DEFAULT_MEDICAL_EXPENSES,
  DEFAULT_SALARY_COMPONENTS, DEFAULT_PAYROLL_PERIODS, DEFAULT_EMPLOYEE_SALARY_STRUCTURES,
  DEFAULT_PAYROLL_RECORDS, DEFAULT_PAYROLL_APPROVALS, DEFAULT_PAYSLIPS,
  DEFAULT_PAYSLIP_DISTRIBUTION_LOGS, DEFAULT_PAYROLL_IMPORT_LOGS, DEFAULT_PAYROLL_SETTINGS,
  DEFAULT_EMAIL_LOGS
} from "./initialData";
import { DEFAULT_TAX_CONFIG } from "./utils/payrollUtils";

export const STORAGE_KEYS = {
  USERS: "ethiore_users",
  DEPARTMENTS: "ethiore_departments",
  EMPLOYEES: "ethiore_employees",
  HOLIDAYS: "ethiore_holidays",
  ATTENDANCE: "ethiore_attendance",
  LEAVES: "ethiore_leaves",
  FAMILY_MEMBERS: "ethiore_family_members",
  MEDICAL_EXPENSES: "ethiore_medical_expenses",
  CONFIG: "ethiore_company_config",
  LOGS: "ethiore_activity_logs",
  CURRENT_USER: "ethiore_current_user",
  EMAIL_LOGS: "ethiore_email_logs",
  // PAYROLL STORAGE KEYS
  SALARY_COMPONENTS: "ethiore_salary_components",
  TAX_CONFIG: "ethiore_tax_config",
  PAYROLL_PERIODS: "ethiore_payroll_periods",
  SALARY_STRUCTURES: "ethiore_employee_salary_structures",
  SALARY_ADJUSTMENTS: "ethiore_salary_adjustments",
  PAYROLL_RECORDS: "ethiore_payroll_records",
  PAYSLIPS: "ethiore_payslips",
  PAYSLIP_DISTRIBUTION_LOGS: "ethiore_payslip_distribution_logs",
  PAYROLL_APPROVALS: "ethiore_payroll_approvals",
  PAYROLL_IMPORT_LOGS: "ethiore_payroll_import_logs",
  PAYROLL_SETTINGS: "ethiore_payroll_settings",
  ROLES: "ethiore_roles",
  ROLE_PERMISSIONS: "ethiore_role_permissions",
  HR_REQUESTS: "ethiore_hr_requests",
  NOTIFICATIONS: "ethiore_notifications",
  DRIVE_ASSOCIATIONS: "ethiore_drive_associations",
  TRAINING_RECORDS: "ethiore_training_records",
  PERFORMANCE_EVALUATIONS: "ethiore_performance_evaluations",
  EMPLOYEE_BENEFITS: "ethiore_employee_benefits",
  LEAVE_ENTITLEMENTS: "ethiore_leave_entitlements",
  LEAVE_BALANCES: "ethiore_leave_balances",
  LEAVE_CARRY_OVERS: "ethiore_leave_carry_overs",
  LEAVE_ADJUSTMENTS: "ethiore_leave_adjustments",
  LEAVE_AUDIT_LOGS: "ethiore_leave_audit_logs",
  LEAVE_IMPORT_LOGS: "ethiore_leave_import_logs"
};

export interface AppState {
  users: User[];
  departments: Department[];
  employees: Employee[];
  holidays: PublicHoliday[];
  attendance: AttendanceRecord[];
  leaves: LeaveRecord[];
  leaveEntitlements: LeaveEntitlement[];
  leaveBalances: EmployeeLeaveBalance[];
  leaveCarryOvers: LeaveCarryOverRecord[];
  leaveAdjustments: LeaveBalanceAdjustment[];
  leaveAuditLogs: ActivityLog[];
  leaveImportLogs?: LeaveImportLog[];
  familyMembers: FamilyMember[];
  medicalExpenses: MedicalExpense[];
  config: CompanyConfig;
  logs: ActivityLog[];
  currentUser: User | null;
  emailLogs: EmailActivityLog[];
  // Payroll State
  salaryComponents: SalaryComponent[];
  taxConfig: TaxConfiguration;
  payrollPeriods: PayrollPeriod[];
  salaryStructures: EmployeeSalaryStructure[];
  salaryAdjustments: SalaryAdjustmentRequest[];
  payrollRecords: PayrollRecord[];
  payslips: Payslip[];
  payslipDistributionLogs: PayslipDistributionLog[];
  payrollApprovals: PayrollApproval[];
  payrollImportLogs: PayrollImportLog[];
  payrollSettings: PayrollSettings;
  roles: SystemRole[];
  rolePermissions: RolePermissions[];
  // ESS & Shared Workspace State
  hrRequests: HRRequest[];
  notifications: EmployeeNotification[];
  driveAssociations: DriveAssociation[];
  trainingRecords: TrainingRecord[];
  performanceEvaluations: PerformanceEvaluation[];
  employeeBenefits: EmployeeBenefit[];
}

export function loadState(): AppState {
  const getOrSeed = <T>(key: string, defaultVal: T): T => {
    try {
      const val = localStorage.getItem(key);
      if (val === null) {
        try {
          localStorage.setItem(key, JSON.stringify(defaultVal));
        } catch {
          // Ignore storage write errors in restricted iframes
        }
        return defaultVal;
      }
      const parsed = JSON.parse(val);
      if (parsed === null || parsed === undefined) {
        return defaultVal;
      }
      return parsed as T;
    } catch {
      return defaultVal;
    }
  };

  const demoEmpIds = new Set(["EMP001", "EMP002", "EMP003", "EMP004"]);
  const demoAttIds = new Set(["ATT001", "ATT002", "ATT003", "ATT004", "ATT005", "ATT006", "ATT007"]);
  const demoLeaveIds = new Set(["L001"]);
  const demoFamIds = new Set(["FAM001", "FAM002", "FAM003"]);
  const demoMedIds = new Set(["MED001", "MED002", "MED003"]);
  const demoLogIds = new Set(["LOG001", "LOG002"]);
  const demoUserEmails = new Set(["admin@ethio-re.com", "hr@ethio-re.com"]);

  const rawUsers = getOrSeed<User[]>(STORAGE_KEYS.USERS, DEFAULT_USERS);
  const rawEmployees = getOrSeed<Employee[]>(STORAGE_KEYS.EMPLOYEES, DEFAULT_EMPLOYEES);
  const rawAttendance = getOrSeed<AttendanceRecord[]>(STORAGE_KEYS.ATTENDANCE, DEFAULT_ATTENDANCE);
  const rawLeaves = getOrSeed<LeaveRecord[]>(STORAGE_KEYS.LEAVES, DEFAULT_LEAVES);
  const rawFamilyMembers = getOrSeed<FamilyMember[]>(STORAGE_KEYS.FAMILY_MEMBERS, DEFAULT_FAMILY_MEMBERS);
  const rawMedicalExpenses = getOrSeed<MedicalExpense[]>(STORAGE_KEYS.MEDICAL_EXPENSES, DEFAULT_MEDICAL_EXPENSES);
  const rawLogs = getOrSeed<ActivityLog[]>(STORAGE_KEYS.LOGS, DEFAULT_ACTIVITY_LOGS);
  let rawCurrentUser = getOrSeed<User | null>(STORAGE_KEYS.CURRENT_USER, null);

  const cleanUsers = rawUsers.filter(u => !demoUserEmails.has(u.email.toLowerCase()));
  const cleanEmployees = rawEmployees.filter(e => !demoEmpIds.has(e.employeeId));
  const cleanAttendance = rawAttendance.filter(a => !demoAttIds.has(a.id) && !demoEmpIds.has(a.employeeId));
  const cleanLeaves = rawLeaves.filter(l => !demoLeaveIds.has(l.id) && !demoEmpIds.has(l.employeeId));
  const cleanFamilyMembers = rawFamilyMembers.filter(f => !demoFamIds.has(f.id) && !demoEmpIds.has(f.employeeId));
  const cleanMedicalExpenses = rawMedicalExpenses.filter(m => !demoMedIds.has(m.id) && !demoEmpIds.has(m.employeeId));
  const cleanLogs = rawLogs.filter(l => !demoLogIds.has(l.id));

  if (rawCurrentUser && demoUserEmails.has(rawCurrentUser.email.toLowerCase())) {
    rawCurrentUser = null;
    localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
  }

  // Persist sanitized state back safely
  try {
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(cleanUsers));
    localStorage.setItem(STORAGE_KEYS.EMPLOYEES, JSON.stringify(cleanEmployees));
    localStorage.setItem(STORAGE_KEYS.ATTENDANCE, JSON.stringify(cleanAttendance));
    localStorage.setItem(STORAGE_KEYS.LEAVES, JSON.stringify(cleanLeaves));
    localStorage.setItem(STORAGE_KEYS.FAMILY_MEMBERS, JSON.stringify(cleanFamilyMembers));
    localStorage.setItem(STORAGE_KEYS.MEDICAL_EXPENSES, JSON.stringify(cleanMedicalExpenses));
    localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(cleanLogs));
  } catch {
    // Ignore storage write errors in restricted iframes
  }

  const rawConfig = getOrSeed<CompanyConfig>(STORAGE_KEYS.CONFIG, DEFAULT_COMPANY_CONFIG);
  const safeConfig: CompanyConfig = {
    ...DEFAULT_COMPANY_CONFIG,
    ...(rawConfig && typeof rawConfig === "object" ? rawConfig : {}),
    profile: {
      ...DEFAULT_COMPANY_CONFIG.profile,
      ...(rawConfig?.profile && typeof rawConfig.profile === "object" ? rawConfig.profile : {}),
    },
    branding: {
      ...DEFAULT_COMPANY_CONFIG.branding,
      ...(rawConfig?.branding && typeof rawConfig.branding === "object" ? rawConfig.branding : {}),
    },
  };

  return {
    users: cleanUsers.length > 0 ? cleanUsers : DEFAULT_USERS,
    departments: getOrSeed<Department[]>(STORAGE_KEYS.DEPARTMENTS, DEFAULT_DEPARTMENTS),
    employees: cleanEmployees,
    holidays: getOrSeed<PublicHoliday[]>(STORAGE_KEYS.HOLIDAYS, DEFAULT_HOLIDAYS),
    attendance: cleanAttendance,
    leaves: cleanLeaves,
    leaveEntitlements: getOrSeed<LeaveEntitlement[]>(STORAGE_KEYS.LEAVE_ENTITLEMENTS, []),
    leaveBalances: getOrSeed<EmployeeLeaveBalance[]>(STORAGE_KEYS.LEAVE_BALANCES, []),
    leaveCarryOvers: getOrSeed<LeaveCarryOverRecord[]>(STORAGE_KEYS.LEAVE_CARRY_OVERS, []),
    leaveAdjustments: getOrSeed<LeaveBalanceAdjustment[]>(STORAGE_KEYS.LEAVE_ADJUSTMENTS, []),
    leaveAuditLogs: getOrSeed<ActivityLog[]>(STORAGE_KEYS.LEAVE_AUDIT_LOGS, []),
    leaveImportLogs: getOrSeed<LeaveImportLog[]>(STORAGE_KEYS.LEAVE_IMPORT_LOGS, []),
    familyMembers: cleanFamilyMembers,
    medicalExpenses: cleanMedicalExpenses,
    config: safeConfig,
    logs: cleanLogs,
    currentUser: rawCurrentUser,
    emailLogs: getOrSeed<EmailActivityLog[]>(STORAGE_KEYS.EMAIL_LOGS, DEFAULT_EMAIL_LOGS),
    // Payroll State Load
    salaryComponents: getOrSeed<SalaryComponent[]>(STORAGE_KEYS.SALARY_COMPONENTS, DEFAULT_SALARY_COMPONENTS),
    taxConfig: getOrSeed<TaxConfiguration>(STORAGE_KEYS.TAX_CONFIG, DEFAULT_TAX_CONFIG),
    payrollPeriods: getOrSeed<PayrollPeriod[]>(STORAGE_KEYS.PAYROLL_PERIODS, DEFAULT_PAYROLL_PERIODS),
    salaryStructures: getOrSeed<EmployeeSalaryStructure[]>(STORAGE_KEYS.SALARY_STRUCTURES, DEFAULT_EMPLOYEE_SALARY_STRUCTURES),
    salaryAdjustments: getOrSeed<SalaryAdjustmentRequest[]>(STORAGE_KEYS.SALARY_ADJUSTMENTS, []),
    payrollRecords: getOrSeed<PayrollRecord[]>(STORAGE_KEYS.PAYROLL_RECORDS, DEFAULT_PAYROLL_RECORDS),
    payslips: getOrSeed<Payslip[]>(STORAGE_KEYS.PAYSLIPS, DEFAULT_PAYSLIPS),
    payslipDistributionLogs: getOrSeed<PayslipDistributionLog[]>(STORAGE_KEYS.PAYSLIP_DISTRIBUTION_LOGS, DEFAULT_PAYSLIP_DISTRIBUTION_LOGS),
    payrollApprovals: getOrSeed<PayrollApproval[]>(STORAGE_KEYS.PAYROLL_APPROVALS, DEFAULT_PAYROLL_APPROVALS),
    payrollImportLogs: getOrSeed<PayrollImportLog[]>(STORAGE_KEYS.PAYROLL_IMPORT_LOGS, DEFAULT_PAYROLL_IMPORT_LOGS),
    payrollSettings: getOrSeed<PayrollSettings>(STORAGE_KEYS.PAYROLL_SETTINGS, DEFAULT_PAYROLL_SETTINGS),
    roles: getOrSeed<SystemRole[]>(STORAGE_KEYS.ROLES, []),
    rolePermissions: getOrSeed<RolePermissions[]>(STORAGE_KEYS.ROLE_PERMISSIONS, []),
    hrRequests: getOrSeed<HRRequest[]>(STORAGE_KEYS.HR_REQUESTS, []),
    notifications: getOrSeed<EmployeeNotification[]>(STORAGE_KEYS.NOTIFICATIONS, []),
    driveAssociations: getOrSeed<DriveAssociation[]>(STORAGE_KEYS.DRIVE_ASSOCIATIONS, []),
    trainingRecords: getOrSeed<TrainingRecord[]>(STORAGE_KEYS.TRAINING_RECORDS, []),
    performanceEvaluations: getOrSeed<PerformanceEvaluation[]>(STORAGE_KEYS.PERFORMANCE_EVALUATIONS, []),
    employeeBenefits: getOrSeed<EmployeeBenefit[]>(STORAGE_KEYS.EMPLOYEE_BENEFITS, [])
  };
}

export function saveState(state: Partial<AppState>) {
  const safeSet = (key: string, value: unknown) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage access or quota errors
    }
  };
  if (state.users !== undefined) safeSet(STORAGE_KEYS.USERS, state.users);
  if (state.departments !== undefined) safeSet(STORAGE_KEYS.DEPARTMENTS, state.departments);
  if (state.employees !== undefined) safeSet(STORAGE_KEYS.EMPLOYEES, state.employees);
  if (state.holidays !== undefined) safeSet(STORAGE_KEYS.HOLIDAYS, state.holidays);
  if (state.attendance !== undefined) safeSet(STORAGE_KEYS.ATTENDANCE, state.attendance);
  if (state.leaves !== undefined) safeSet(STORAGE_KEYS.LEAVES, state.leaves);
  if (state.leaveEntitlements !== undefined) safeSet(STORAGE_KEYS.LEAVE_ENTITLEMENTS, state.leaveEntitlements);
  if (state.leaveBalances !== undefined) safeSet(STORAGE_KEYS.LEAVE_BALANCES, state.leaveBalances);
  if (state.leaveCarryOvers !== undefined) safeSet(STORAGE_KEYS.LEAVE_CARRY_OVERS, state.leaveCarryOvers);
  if (state.leaveAdjustments !== undefined) safeSet(STORAGE_KEYS.LEAVE_ADJUSTMENTS, state.leaveAdjustments);
  if (state.leaveAuditLogs !== undefined) safeSet(STORAGE_KEYS.LEAVE_AUDIT_LOGS, state.leaveAuditLogs);
  if (state.leaveImportLogs !== undefined) safeSet(STORAGE_KEYS.LEAVE_IMPORT_LOGS, state.leaveImportLogs);
  if (state.familyMembers !== undefined) safeSet(STORAGE_KEYS.FAMILY_MEMBERS, state.familyMembers);
  if (state.medicalExpenses !== undefined) safeSet(STORAGE_KEYS.MEDICAL_EXPENSES, state.medicalExpenses);
  if (state.config !== undefined) safeSet(STORAGE_KEYS.CONFIG, state.config);
  if (state.logs !== undefined) safeSet(STORAGE_KEYS.LOGS, state.logs);
  if (state.currentUser !== undefined) safeSet(STORAGE_KEYS.CURRENT_USER, state.currentUser);
  if (state.emailLogs !== undefined) safeSet(STORAGE_KEYS.EMAIL_LOGS, state.emailLogs);

  // Payroll save
  if (state.salaryComponents !== undefined) safeSet(STORAGE_KEYS.SALARY_COMPONENTS, state.salaryComponents);
  if (state.taxConfig !== undefined) safeSet(STORAGE_KEYS.TAX_CONFIG, state.taxConfig);
  if (state.payrollPeriods !== undefined) safeSet(STORAGE_KEYS.PAYROLL_PERIODS, state.payrollPeriods);
  if (state.salaryStructures !== undefined) safeSet(STORAGE_KEYS.SALARY_STRUCTURES, state.salaryStructures);
  if (state.salaryAdjustments !== undefined) safeSet(STORAGE_KEYS.SALARY_ADJUSTMENTS, state.salaryAdjustments);
  if (state.payrollRecords !== undefined) safeSet(STORAGE_KEYS.PAYROLL_RECORDS, state.payrollRecords);
  if (state.payslips !== undefined) safeSet(STORAGE_KEYS.PAYSLIPS, state.payslips);
  if (state.payslipDistributionLogs !== undefined) safeSet(STORAGE_KEYS.PAYSLIP_DISTRIBUTION_LOGS, state.payslipDistributionLogs);
  if (state.payrollApprovals !== undefined) safeSet(STORAGE_KEYS.PAYROLL_APPROVALS, state.payrollApprovals);
  if (state.payrollImportLogs !== undefined) safeSet(STORAGE_KEYS.PAYROLL_IMPORT_LOGS, state.payrollImportLogs);
  if (state.payrollSettings !== undefined) safeSet(STORAGE_KEYS.PAYROLL_SETTINGS, state.payrollSettings);
  if (state.roles !== undefined) safeSet(STORAGE_KEYS.ROLES, state.roles);
  if (state.rolePermissions !== undefined) safeSet(STORAGE_KEYS.ROLE_PERMISSIONS, state.rolePermissions);
  if (state.hrRequests !== undefined) safeSet(STORAGE_KEYS.HR_REQUESTS, state.hrRequests);
  if (state.notifications !== undefined) safeSet(STORAGE_KEYS.NOTIFICATIONS, state.notifications);
  if (state.driveAssociations !== undefined) safeSet(STORAGE_KEYS.DRIVE_ASSOCIATIONS, state.driveAssociations);
  if (state.trainingRecords !== undefined) safeSet(STORAGE_KEYS.TRAINING_RECORDS, state.trainingRecords);
  if (state.performanceEvaluations !== undefined) safeSet(STORAGE_KEYS.PERFORMANCE_EVALUATIONS, state.performanceEvaluations);
  if (state.employeeBenefits !== undefined) safeSet(STORAGE_KEYS.EMPLOYEE_BENEFITS, state.employeeBenefits);
}

/**
 * Clears sensitive operational localStorage data on logout to prevent cross-user leakage
 * in shared browser sessions.
 */
export function clearSensitiveWorkspaceStorage(): void {
  const keysToClear = [
    STORAGE_KEYS.USERS,
    STORAGE_KEYS.EMPLOYEES,
    STORAGE_KEYS.ATTENDANCE,
    STORAGE_KEYS.LEAVES,
    STORAGE_KEYS.LEAVE_ENTITLEMENTS,
    STORAGE_KEYS.LEAVE_BALANCES,
    STORAGE_KEYS.LEAVE_CARRY_OVERS,
    STORAGE_KEYS.LEAVE_ADJUSTMENTS,
    STORAGE_KEYS.LEAVE_AUDIT_LOGS,
    STORAGE_KEYS.LEAVE_IMPORT_LOGS,
    STORAGE_KEYS.FAMILY_MEMBERS,
    STORAGE_KEYS.MEDICAL_EXPENSES,
    STORAGE_KEYS.LOGS,
    STORAGE_KEYS.CURRENT_USER,
    STORAGE_KEYS.EMAIL_LOGS,
    STORAGE_KEYS.SALARY_STRUCTURES,
    STORAGE_KEYS.SALARY_ADJUSTMENTS,
    STORAGE_KEYS.PAYROLL_RECORDS,
    STORAGE_KEYS.PAYSLIPS,
    STORAGE_KEYS.PAYSLIP_DISTRIBUTION_LOGS,
    STORAGE_KEYS.PAYROLL_APPROVALS,
    STORAGE_KEYS.PAYROLL_IMPORT_LOGS,
    STORAGE_KEYS.HR_REQUESTS,
    STORAGE_KEYS.NOTIFICATIONS,
    STORAGE_KEYS.DRIVE_ASSOCIATIONS,
    STORAGE_KEYS.TRAINING_RECORDS,
    STORAGE_KEYS.PERFORMANCE_EVALUATIONS,
    STORAGE_KEYS.EMPLOYEE_BENEFITS,
  ];
  keysToClear.forEach((k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      // Ignore storage access errors
    }
  });
}

/**
 * Strictly scopes client-side workspace state to the authenticated employee's own records.
 */
export function scopeAppStateForEmployee(
  state: AppState,
  employeeId?: string,
  user?: User | null
): AppState {
  const empId = employeeId || user?.employeeId;
  const uid = user?.id;
  const normEmail = (user?.email || "").trim().toLowerCase();
  const isOwnEmp = (id?: string, email?: string, empUid?: string | null) =>
    Boolean(
      (uid && empUid && empUid === uid) ||
        (empId && id === empId) ||
        (normEmail && email && email.trim().toLowerCase() === normEmail)
    );

  return {
    ...state,
    users: user ? [user] : [],
    employees: (state.employees || []).filter((e) => !e.isDeleted && isOwnEmp(e.employeeId, e.email, e.uid)),
    attendance: empId ? (state.attendance || []).filter((a) => !a.isDeleted && a.employeeId === empId) : [],
    leaves: empId ? (state.leaves || []).filter((l) => !l.isDeleted && l.employeeId === empId) : [],
    leaveEntitlements: empId ? (state.leaveEntitlements || []).filter((le) => le.employeeId === empId) : [],
    leaveBalances: empId ? (state.leaveBalances || []).filter((lb) => lb.employeeId === empId) : [],
    leaveCarryOvers: empId ? (state.leaveCarryOvers || []).filter((co) => co.employeeId === empId) : [],
    leaveAdjustments: empId ? (state.leaveAdjustments || []).filter((adj) => adj.employeeId === empId) : [],
    leaveAuditLogs: [],
    leaveImportLogs: [],
    familyMembers: empId ? (state.familyMembers || []).filter((f) => f.employeeId === empId) : [],
    medicalExpenses: empId ? (state.medicalExpenses || []).filter((m) => m.employeeId === empId) : [],
    salaryStructures: empId ? (state.salaryStructures || []).filter((s) => s.employeeId === empId) : [],
    salaryAdjustments: empId
      ? (state.salaryAdjustments || []).filter((a) => a.employeeId === empId && a.status === "Approved")
      : [],
    payrollRecords: empId ? (state.payrollRecords || []).filter((p) => !p.isDeleted && p.employeeId === empId) : [],
    payslips: empId ? (state.payslips || []).filter((p) => p.employeeId === empId) : [],
    payslipDistributionLogs: [],
    payrollApprovals: [],
    payrollImportLogs: [],
    logs: [],
    emailLogs: [],
    hrRequests: empId ? (state.hrRequests || []).filter((r) => r.employeeId === empId) : [],
    notifications: (state.notifications || []).filter(
      (n) =>
        n.category === "announcement" ||
        (empId && n.recipientEmployeeId === empId) ||
        (normEmail && n.recipientEmail?.trim().toLowerCase() === normEmail)
    ),
    driveAssociations: empId
      ? (state.driveAssociations || []).filter((d) => d.targetType === "Employee" && d.targetId === empId)
      : [],
    trainingRecords: empId
      ? (state.trainingRecords || []).filter(
          (t) => t.employeeId === empId || (normEmail && t.employeeEmail?.trim().toLowerCase() === normEmail)
        )
      : [],
    performanceEvaluations: empId
      ? (state.performanceEvaluations || []).filter(
          (e) => e.employeeId === empId || (normEmail && e.employeeEmail?.trim().toLowerCase() === normEmail)
        )
      : [],
    employeeBenefits: empId
      ? (state.employeeBenefits || []).filter(
          (b) => b.employeeId === empId || (normEmail && b.employeeEmail?.trim().toLowerCase() === normEmail)
        )
      : [],
  };
}

// Global logger helper
export function logActivity(
  state: AppState,
  module: string,
  action: string,
  recordEntity: string,
  details: string
): ActivityLog[] {
  const currentUser = state.currentUser;
  const newLog: ActivityLog = {
    id: `LOG${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString().replace("T", " ").substring(0, 19),
    userId: currentUser ? currentUser.id : "SYSTEM",
    userEmail: currentUser ? currentUser.email : "system@ethio-re.com",
    userRole: currentUser ? currentUser.role : "System",
    module,
    action,
    recordEntity,
    details
  };
  
  const updatedLogs = [newLog, ...state.logs];
  // Limit to 500 logs for efficiency
  const slicedLogs = updatedLogs.slice(0, 500);
  saveState({ logs: slicedLogs });
  return slicedLogs;
}
