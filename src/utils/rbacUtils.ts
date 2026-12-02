import {
  SystemRole,
  RolePermissions,
  ActionPermissions,
  ModulePermission,
  DataScope,
  User,
  Department,
  Employee,
} from "../types";
import {
  APP_MODULES,
  DEFAULT_ACTIONS,
  EMPLOYEE_BLOCKED_ADMIN_MODULES,
  getModuleSubmenusForRole,
} from "../config/permissions";

export const UNAUTHORIZED_EMPLOYEE_RECORD_MSG =
  "You are not authorized to access this employee record.";

export const MISSING_EMPLOYEE_LINK_MSG =
  "Your account is not linked to an employee record. Please contact HR.";

export const INSUFFICIENT_PERMISSION_MSG =
  "You do not have permission to perform this action.";

export const FIRESTORE_SYNC_ERROR_MSG =
  "Unable to synchronize your records. Please retry or contact the system administrator.";

export const DEFAULT_ROLES: SystemRole[] = [
  {
    id: "Administrator",
    name: "Administrator",
    description: "Full system access with all administrative privileges.",
    status: "Active",
    isSystem: true,
    createdDate: "2026-01-01",
    updatedDate: "2026-01-01",
  },
  {
    id: "HR Officer",
    name: "HR Officer",
    description:
      "Operational access to employee management, attendance, leaves, medical benefits, and payroll processing.",
    status: "Active",
    isSystem: true,
    createdDate: "2026-01-01",
    updatedDate: "2026-01-01",
  },
  {
    id: "Department Head",
    name: "Department Head",
    description:
      "Access to department-specific employee directories, reports, attendance, and leave approvals.",
    status: "Active",
    isSystem: true,
    createdDate: "2026-01-01",
    updatedDate: "2026-01-01",
  },
  {
    id: "Employee",
    name: "Employee",
    description:
      "Employee Self-Service (ESS) access strictly limited to own profile, attendance, leave, payslips, documents, requests, notifications, and account settings.",
    status: "Active",
    isSystem: true,
    createdDate: "2026-01-01",
    updatedDate: "2026-01-01",
  },
  {
    id: "Auditor",
    name: "Auditor",
    description:
      "Read-only access to operational modules, audit logs, and compliance reports.",
    status: "Active",
    isSystem: true,
    createdDate: "2026-01-01",
    updatedDate: "2026-01-01",
  },
  {
    id: "Accountant",
    name: "Accountant",
    description:
      "Responsible for authorized financial, payroll, salary, and accounting-related operations within Ethio-Re HRMS.",
    status: "Active",
    isSystem: true,
    createdDate: "2026-01-01",
    updatedDate: "2026-01-01",
  },
];

export const getDefaultDataScope = (roleId?: string): DataScope => {
  if (roleId === "Employee") return "own";
  if (roleId === "Department Head") return "team";
  return "all";
};

const getFullActions = (): ActionPermissions => ({
  view: true,
  create: true,
  edit: true,
  delete: true,
  approve: true,
  export: true,
  print: true,
  manage: true,
});

const getReadOnlyActions = (): ActionPermissions => ({
  view: true,
  create: false,
  edit: false,
  delete: false,
  approve: false,
  export: true,
  print: true,
  manage: false,
});

export const createEmptyModulePermissions = (
  roleId?: string
): { [moduleId: string]: ModulePermission } => {
  const defaultScope = getDefaultDataScope(roleId);
  const modulePermissions: { [moduleId: string]: ModulePermission } = {};
  APP_MODULES.forEach((module) => {
    const submenus: { [submenuId: string]: boolean } = {};
    getModuleSubmenusForRole(module, roleId).forEach((sub) => {
      submenus[sub.id] = false;
    });
    modulePermissions[module.id] = {
      enabled: false,
      actions: { ...DEFAULT_ACTIONS },
      submenus,
      dataScope: defaultScope,
    };
  });
  return modulePermissions;
};

export const getDefaultRolePermissions = (roleId: string): RolePermissions => {
  const modulePermissions = createEmptyModulePermissions(roleId);

  if (roleId === "Administrator") {
    APP_MODULES.forEach((m) => {
      modulePermissions[m.id].enabled = true;
      modulePermissions[m.id].actions = getFullActions();
      modulePermissions[m.id].dataScope = "all";
      Object.keys(modulePermissions[m.id].submenus).forEach((s) => {
        modulePermissions[m.id].submenus[s] = true;
      });
    });
  } else if (roleId === "HR Officer" || roleId === "HR Manager") {
    modulePermissions.dashboard.enabled = true;
    modulePermissions.dashboard.actions = { ...DEFAULT_ACTIONS, view: true };

    modulePermissions.employees.enabled = true;
    modulePermissions.employees.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: false,
      export: true,
      print: true,
      manage: true,
    };
    modulePermissions.employees.submenus = {
      directory: true,
      enrollment: true,
      bulk_import: true,
    };

    modulePermissions.departments.enabled = true;
    modulePermissions.departments.actions = {
      view: true,
      create: true,
      edit: true,
      delete: false,
      approve: false,
      export: true,
      print: true,
      manage: true,
    };

    modulePermissions.leaves.enabled = true;
    modulePermissions.leaves.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: true,
      export: true,
      print: true,
      manage: true,
    };
    modulePermissions.leaves.submenus = {
      dashboard: true,
      register: true,
      history: true,
      balances: true,
      carry_over: true,
      adjustments: true,
      reconciliation: true,
      import: true,
      calendar: true,
      config: false,
      reports: true,
    };

    modulePermissions.attendance.enabled = true;
    modulePermissions.attendance.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: true,
      export: true,
      print: true,
      manage: true,
    };

    modulePermissions.medical.enabled = true;
    modulePermissions.medical.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: true,
      export: true,
      print: true,
      manage: true,
    };
    modulePermissions.medical.submenus = {
      dashboard: true,
      claims: true,
      family: true,
      policy: true,
      reports: true,
    };

    modulePermissions.payroll.enabled = true;
    modulePermissions.payroll.actions = {
      view: true,
      create: true,
      edit: true,
      delete: false,
      approve: true,
      export: true,
      print: true,
      manage: true,
    };
    modulePermissions.payroll.submenus = {
      dashboard: true,
      config: false,
      salary_setup: true,
      salary_adjustments: true,
      processing: true,
      approval: true,
      payslips: true,
      csv_import: true,
      csv_export: true,
      reports: true,
      history: true,
    };

    modulePermissions.documents.enabled = true;
    modulePermissions.documents.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: false,
      export: true,
      print: true,
      manage: true,
    };

    modulePermissions.training.enabled = true;
    modulePermissions.training.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: true,
      export: true,
      print: true,
      manage: true,
    };
    modulePermissions.training.submenus = {
      records: true,
      evaluations: true,
      requests: true,
    };

    modulePermissions.requests.enabled = true;
    modulePermissions.requests.actions = {
      view: true,
      create: true,
      edit: true,
      delete: false,
      approve: true,
      export: true,
      print: true,
      manage: true,
    };
    modulePermissions.requests.submenus = {
      review_queue: true,
      submit: true,
      my_requests: true,
      status: true,
    };

    modulePermissions.notifications.enabled = true;
    modulePermissions.notifications.actions = {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: false,
      export: false,
      print: false,
      manage: true,
    };
    modulePermissions.notifications.submenus = {
      personal: true,
      announcements: true,
    };

    modulePermissions.account.enabled = true;
    modulePermissions.account.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true,
    };
    modulePermissions.account.submenus = {
      change_password: true,
      security: true,
      logout: true,
    };

    modulePermissions.reports.enabled = true;
    modulePermissions.reports.actions = getReadOnlyActions();
    modulePermissions.reports.submenus = {
      directory: true,
      statistics: true,
      leaves: true,
      attendance: true,
      audit: false,
    };

    modulePermissions.help.enabled = true;
    modulePermissions.help.actions = { ...DEFAULT_ACTIONS, view: true };
  } else if (roleId === "Department Head") {
    modulePermissions.dashboard.enabled = true;
    modulePermissions.dashboard.actions = { ...DEFAULT_ACTIONS, view: true };

    modulePermissions.employees.enabled = true;
    modulePermissions.employees.actions = getReadOnlyActions();
    modulePermissions.employees.submenus = {
      directory: true,
      enrollment: false,
      bulk_import: false,
    };

    modulePermissions.departments.enabled = true;
    modulePermissions.departments.actions = { ...DEFAULT_ACTIONS, view: true };

    modulePermissions.leaves.enabled = true;
    modulePermissions.leaves.actions = {
      view: true,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: true,
      print: true,
      manage: false,
    };
    modulePermissions.leaves.submenus = {
      dashboard: true,
      register: false,
      history: true,
      balances: true,
      carry_over: false,
      adjustments: false,
      reconciliation: false,
      import: false,
      calendar: true,
      config: false,
      reports: true,
    };

    modulePermissions.attendance.enabled = true;
    modulePermissions.attendance.actions = {
      view: true,
      create: false,
      edit: false,
      delete: false,
      approve: true,
      export: true,
      print: true,
      manage: false,
    };

    modulePermissions.medical.enabled = true;
    modulePermissions.medical.actions = {
      view: true,
      create: true,
      edit: false,
      delete: false,
      approve: false,
      export: false,
      print: false,
      manage: false,
    };
    modulePermissions.medical.submenus = {
      dashboard: true,
      claims: true,
      family: true,
      policy: false,
      reports: false,
    };

    modulePermissions.payroll.enabled = true;
    modulePermissions.payroll.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.payroll.submenus = {
      dashboard: true,
      config: false,
      salary_setup: false,
      salary_adjustments: false,
      processing: false,
      approval: false,
      payslips: true,
      csv_import: false,
      csv_export: false,
      reports: false,
      history: false,
    };

    modulePermissions.documents.enabled = true;
    modulePermissions.documents.actions = { ...DEFAULT_ACTIONS, view: true };

    modulePermissions.training.enabled = true;
    modulePermissions.training.actions = {
      view: true,
      create: true,
      edit: false,
      delete: false,
      approve: true,
      export: true,
      print: true,
      manage: false,
    };
    modulePermissions.training.submenus = {
      records: true,
      evaluations: true,
      requests: true,
    };

    modulePermissions.requests.enabled = true;
    modulePermissions.requests.actions = {
      view: true,
      create: true,
      edit: true,
      delete: false,
      approve: false,
      export: false,
      print: false,
      manage: false,
    };
    modulePermissions.requests.submenus = {
      review_queue: false,
      submit: true,
      my_requests: true,
      status: true,
    };

    modulePermissions.notifications.enabled = true;
    modulePermissions.notifications.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true,
    };
    modulePermissions.notifications.submenus = {
      personal: true,
      announcements: true,
    };

    modulePermissions.account.enabled = true;
    modulePermissions.account.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true,
    };
    modulePermissions.account.submenus = {
      change_password: true,
      security: true,
      logout: true,
    };

    modulePermissions.reports.enabled = true;
    modulePermissions.reports.actions = getReadOnlyActions();
    modulePermissions.reports.submenus = {
      directory: true,
      statistics: true,
      leaves: true,
      attendance: true,
      audit: false,
    };

    modulePermissions.help.enabled = true;
    modulePermissions.help.actions = { ...DEFAULT_ACTIONS, view: true };
  } else if (roleId === "Auditor") {
    APP_MODULES.forEach((m) => {
      modulePermissions[m.id].enabled = true;
      modulePermissions[m.id].actions = getReadOnlyActions();
      modulePermissions[m.id].dataScope = "all";
      Object.keys(modulePermissions[m.id].submenus).forEach((s) => {
        modulePermissions[m.id].submenus[s] = true;
      });
    });
    if (modulePermissions.leaves?.submenus) {
      modulePermissions.leaves.submenus.import = false;
    }
    modulePermissions.account.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true,
    };
  } else if (roleId === "Employee") {
    // 1. My Dashboard
    modulePermissions.dashboard.enabled = true;
    modulePermissions.dashboard.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.dashboard.dataScope = "own";

    // 2. My Profile
    modulePermissions.employees.enabled = true;
    modulePermissions.employees.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.employees.dataScope = "own";
    modulePermissions.employees.submenus = {
      personal_info: true,
      employment_info: true,
      contact_info: true,
      dept_position: true,
      my_documents: true,
      request_update: true,
    };

    // 3. My Attendance
    modulePermissions.attendance.enabled = true;
    modulePermissions.attendance.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.attendance.dataScope = "own";
    modulePermissions.attendance.submenus = {
      daily: true,
      monthly: true,
      history: true,
      correction: true,
    };

    // 4. My Leave (Read-Only Self-Service Balance & History; HR registers leave)
    modulePermissions.leaves.enabled = true;
    modulePermissions.leaves.actions = {
      view: true,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: false,
      print: false,
      manage: false,
    };
    modulePermissions.leaves.dataScope = "own";
    modulePermissions.leaves.submenus = {
      balances: true,
      history: true,
    };

    // 5. My Payroll (Read-only & Export/Print own payslip)
    modulePermissions.payroll.enabled = true;
    modulePermissions.payroll.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      export: true,
      print: true,
    };
    modulePermissions.payroll.dataScope = "own";
    modulePermissions.payroll.submenus = {
      payslips: true,
      salary_history: true,
      tax_deductions: true,
      download_payslip: true,
    };

    // 6. My Documents
    modulePermissions.documents.enabled = true;
    modulePermissions.documents.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      export: true,
      print: true,
    };
    modulePermissions.documents.dataScope = "own";
    modulePermissions.documents.submenus = {
      employment_contract: true,
      appointment_letter: true,
      promotion_letter: true,
      transfer_letter: true,
      salary_adjustment_letter: true,
      confirmation_letter: true,
      other_hr: true,
    };

    // 6b. Training & Performance
    modulePermissions.training.enabled = true;
    modulePermissions.training.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      export: true,
      print: true,
    };
    modulePermissions.training.dataScope = "own";
    modulePermissions.training.submenus = {
      training_history: true,
      certificates: true,
      evaluations: true,
      development_plans: true,
      training_requests: true,
    };

    // 7. My Requests
    modulePermissions.requests.enabled = true;
    modulePermissions.requests.actions = {
      view: true,
      create: true,
      edit: true, // For cancelling own pending requests
      delete: false,
      approve: false,
      export: false,
      print: false,
      manage: false,
    };
    modulePermissions.requests.dataScope = "own";
    modulePermissions.requests.submenus = {
      submit: true,
      my_requests: true,
      status: true,
    };

    // 8. Notifications
    modulePermissions.notifications.enabled = true;
    modulePermissions.notifications.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true, // Mark notifications read
    };
    modulePermissions.notifications.dataScope = "own";
    modulePermissions.notifications.submenus = {
      personal: true,
      announcements: true,
    };

    // 9. My Account
    modulePermissions.account.enabled = true;
    modulePermissions.account.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true,
    };
    modulePermissions.account.dataScope = "own";
    modulePermissions.account.submenus = {
      change_password: true,
      security: true,
      logout: true,
    };

    // 10. Benefits & Medical (ESS: view own medical summary, register/edit own family members, submit/edit own pending medical claims, view insurance & welfare)
    modulePermissions.medical.enabled = true;
    modulePermissions.medical.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      create: true,
      edit: true,
    };
    modulePermissions.medical.dataScope = "own";
    modulePermissions.medical.submenus = {
      dashboard: true,
      claims: true,
      family: true,
      insurance_welfare: true,
      reimbursement_request: true,
    };

    // 11. Help Center
    modulePermissions.help.enabled = true;
    modulePermissions.help.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.help.dataScope = "own";

    // Explicitly disabled administrative/non-ESS modules for Employee
    modulePermissions.departments.enabled = false;
    modulePermissions.reports.enabled = false;
    modulePermissions.settings.enabled = false;
  } else if (roleId === "Accountant") {
    // Least-privilege baseline for Accountant (Admin can expand/revoke dynamically)
    // 1. Dashboard (View)
    modulePermissions.dashboard.enabled = true;
    modulePermissions.dashboard.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.dashboard.dataScope = "all";

    // 2. Employee Master (View-only Limited Directory: Corporate Work Profile only)
    modulePermissions.employees.enabled = true;
    modulePermissions.employees.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.employees.dataScope = "all";
    modulePermissions.employees.submenus = {
      directory: true,
      enrollment: false,
      bulk_import: false,
    };

    // 3. Payroll (View Dashboard & Payslips; View/Export/Print Payroll Reports; sensitive setup/processing/approval off by default)
    modulePermissions.payroll.enabled = true;
    modulePermissions.payroll.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.payroll.dataScope = "all";
    modulePermissions.payroll.submenus = {
      dashboard: true,
      config: false,
      salary_setup: false,
      salary_adjustments: false,
      processing: false,
      approval: false,
      payslips: true,
      csv_import: false,
      csv_export: false,
      reports: true,
      history: false,
    };
    modulePermissions.payroll.submenuActions = {
      dashboard: { view: true },
      payslips: { view: true },
      reports: { view: true, export: true, print: true },
    };

    // 4. Reports (Directory Summary & Statistics with View, Export, Print)
    modulePermissions.reports.enabled = true;
    modulePermissions.reports.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      export: true,
      print: true,
    };
    modulePermissions.reports.dataScope = "all";
    modulePermissions.reports.submenus = {
      directory: true,
      statistics: true,
      leaves: false,
      attendance: false,
      audit: false,
    };
    modulePermissions.reports.submenuActions = {
      directory: { view: true, export: true, print: true },
      statistics: { view: true, export: true, print: true },
    };

    // 5. Notifications (View Personal & HR Announcements)
    modulePermissions.notifications.enabled = true;
    modulePermissions.notifications.actions = { ...DEFAULT_ACTIONS, view: true };
    modulePermissions.notifications.dataScope = "own";
    modulePermissions.notifications.submenus = {
      personal: true,
      announcements: true,
    };

    // 6. My Account (Password & Security)
    modulePermissions.account.enabled = true;
    modulePermissions.account.actions = {
      ...DEFAULT_ACTIONS,
      view: true,
      edit: true,
    };
    modulePermissions.account.dataScope = "own";
    modulePermissions.account.submenus = {
      change_password: true,
      security: true,
      logout: true,
    };

    // Explicitly disabled by default (Administrator may grant as needed)
    modulePermissions.departments.enabled = false;
    modulePermissions.attendance.enabled = false;
    modulePermissions.leaves.enabled = false;
    modulePermissions.medical.enabled = false;
    modulePermissions.documents.enabled = false;
    modulePermissions.training.enabled = false;
    modulePermissions.requests.enabled = false;
    modulePermissions.settings.enabled = false;
    modulePermissions.help.enabled = false;
  }

  return {
    id: roleId,
    roleId,
    modulePermissions,
    essMigrated: roleId === "Employee",
    essCapabilitiesVersion: roleId === "Employee" ? 5 : undefined,
    updatedBy: "System",
    updatedAt: new Date().toISOString(),
  };
};

export const normalizeRolePermissions = (
  perm: RolePermissions
): RolePermissions => {
  // Migrate legacy Employee role permissions from Firestore once to the strict ESS model
  if (perm.roleId === "Employee" && !perm.essMigrated) {
    const essDefaults = getDefaultRolePermissions("Employee");
    return {
      ...essDefaults,
      id: perm.id || "Employee",
      updatedBy: perm.updatedBy || "System ESS Migration",
      updatedAt: perm.updatedAt || new Date().toISOString(),
      essMigrated: true,
      essCapabilitiesVersion: 5,
    };
  }

  const defaultForRole = getDefaultRolePermissions(perm.roleId);
  const defaultScope = getDefaultDataScope(perm.roleId);
  const normalized = createEmptyModulePermissions(perm.roleId);

  Object.keys(normalized).forEach((moduleId) => {
    const existingMod = perm.modulePermissions?.[moduleId];
    if (existingMod !== undefined) {
      normalized[moduleId].enabled = Boolean(existingMod.enabled);
      normalized[moduleId].dataScope =
        existingMod.dataScope ||
        (perm.roleId === "Employee" ? "own" : defaultScope);
      normalized[moduleId].actions = {
        view: Boolean(existingMod.actions?.view),
        create: Boolean(existingMod.actions?.create),
        edit: Boolean(existingMod.actions?.edit),
        delete: Boolean(existingMod.actions?.delete),
        approve: Boolean(existingMod.actions?.approve),
        export: Boolean(existingMod.actions?.export),
        print:
          existingMod.actions?.print !== undefined
            ? Boolean(existingMod.actions.print)
            : Boolean(existingMod.actions?.export),
        manage:
          existingMod.actions?.manage !== undefined
            ? Boolean(existingMod.actions.manage)
            : Boolean(defaultForRole.modulePermissions[moduleId]?.actions?.manage),
      };
      Object.keys(normalized[moduleId].submenus).forEach((subId) => {
        if (
          moduleId === "reports" &&
          subId === "statistics" &&
          existingMod.submenus?.statistics === undefined
        ) {
          normalized[moduleId].submenus[subId] = Boolean(
            existingMod.submenus?.directory
          );
        } else if (
          moduleId === "payroll" &&
          subId === "salary_adjustments" &&
          existingMod.submenus?.salary_adjustments === undefined
        ) {
          normalized[moduleId].submenus[subId] = Boolean(
            defaultForRole.modulePermissions.payroll?.submenus?.salary_adjustments
          );
        } else if (
          moduleId === "leaves" &&
          perm.roleId !== "Employee" &&
          existingMod.submenus?.[subId] === undefined &&
          ["register", "history", "carry_over", "adjustments", "reconciliation", "import"].includes(subId)
        ) {
          const defaultSubVal = Boolean(defaultForRole.modulePermissions.leaves?.submenus?.[subId]);
          const hadLegacyApps = Boolean((existingMod.submenus as any)?.applications);
          if (subId === "history") {
            normalized[moduleId].submenus[subId] = defaultSubVal || hadLegacyApps;
          } else {
            normalized[moduleId].submenus[subId] = defaultSubVal;
          }
        } else {
          normalized[moduleId].submenus[subId] = Boolean(
            existingMod.submenus?.[subId]
          );
        }
      });
      const sourceSubActions =
        existingMod.submenuActions !== undefined
          ? existingMod.submenuActions
          : defaultForRole.modulePermissions[moduleId]?.submenuActions;
      if (sourceSubActions && typeof sourceSubActions === "object") {
        const cleanSubActions: { [submenuId: string]: Partial<ActionPermissions> } = {};
        Object.entries(sourceSubActions).forEach(([subId, actMap]) => {
          if (!(subId in normalized[moduleId].submenus) || !actMap || typeof actMap !== "object") {
            return;
          }
          const cleanedActs: Partial<ActionPermissions> = {};
          (Object.keys(DEFAULT_ACTIONS) as (keyof ActionPermissions)[]).forEach((actKey) => {
            if (typeof actMap[actKey] === "boolean") {
              cleanedActs[actKey] = actMap[actKey];
            }
          });
          if (Object.keys(cleanedActs).length > 0) {
            cleanSubActions[subId] = cleanedActs;
          }
        });
        if (Object.keys(cleanSubActions).length > 0) {
          normalized[moduleId].submenuActions = cleanSubActions;
        }
      }
    } else if (defaultForRole.modulePermissions[moduleId]) {
      // Seed newly introduced modules (requests, notifications, account) cleanly onto older Firestore docs
      normalized[moduleId] = JSON.parse(
        JSON.stringify(defaultForRole.modulePermissions[moduleId])
      );
    }
  });

  if (perm.roleId === "Employee") {
    if (!perm.essCapabilitiesVersion || perm.essCapabilitiesVersion < 2) {
      if (defaultForRole.modulePermissions.medical) {
        normalized.medical = JSON.parse(JSON.stringify(defaultForRole.modulePermissions.medical));
      }
      if (defaultForRole.modulePermissions.help) {
        normalized.help = JSON.parse(JSON.stringify(defaultForRole.modulePermissions.help));
      }
    }
    if (!perm.essCapabilitiesVersion || perm.essCapabilitiesVersion < 3) {
      if (defaultForRole.modulePermissions.training) {
        normalized.training = JSON.parse(JSON.stringify(defaultForRole.modulePermissions.training));
      }
      if (normalized.documents) {
        normalized.documents.submenus = {
          ...normalized.documents.submenus,
          promotion_letter: true,
          transfer_letter: true,
          salary_adjustment_letter: true,
          confirmation_letter: true,
        };
      }
      if (normalized.medical) {
        normalized.medical.submenus = {
          ...normalized.medical.submenus,
          insurance_welfare: true,
          reimbursement_request: true,
        };
      }
    }
    if (!perm.essCapabilitiesVersion || perm.essCapabilitiesVersion < 4) {
      if (defaultForRole.modulePermissions.leaves) {
        normalized.leaves = JSON.parse(JSON.stringify(defaultForRole.modulePermissions.leaves));
      }
    }
    if (!perm.essCapabilitiesVersion || perm.essCapabilitiesVersion < 5) {
      if (defaultForRole.modulePermissions.medical) {
        normalized.medical = JSON.parse(JSON.stringify(defaultForRole.modulePermissions.medical));
      }
    }
    EMPLOYEE_BLOCKED_ADMIN_MODULES.forEach((blocked) => {
      if (normalized[blocked]) {
        normalized[blocked].enabled = false;
        normalized[blocked].actions = { ...DEFAULT_ACTIONS };
      }
    });
  }

  return {
    ...perm,
    essMigrated: perm.essMigrated ?? perm.roleId === "Employee",
    essCapabilitiesVersion:
      perm.roleId === "Employee" ? Math.max(5, perm.essCapabilitiesVersion || 0) : perm.essCapabilitiesVersion,
    modulePermissions: normalized,
  };
};

export const enforceAdminSafeguard = (
  perm: RolePermissions
): RolePermissions => {
  if (perm.roleId !== "Administrator") return perm;
  const cloned: RolePermissions = JSON.parse(JSON.stringify(perm));
  if (cloned.modulePermissions.settings) {
    cloned.modulePermissions.settings.enabled = true;
    cloned.modulePermissions.settings.actions.view = true;
    cloned.modulePermissions.settings.actions.edit = true;
    cloned.modulePermissions.settings.submenus.roles = true;
    cloned.modulePermissions.settings.submenus.users = true;
  }
  return cloned;
};

export const getEffectiveRolePermissions = (
  roles: SystemRole[],
  rolePermissions: RolePermissions[],
  roleId: string | undefined
): RolePermissions | undefined => {
  if (!roleId) return undefined;
  const roleObj = roles.find((r) => r.id === roleId || r.name === roleId);
  if (roleObj && roleObj.status === "Inactive") {
    return undefined;
  }
  const found = rolePermissions.find(
    (p) => p.roleId === roleId || (roleObj && p.roleId === roleObj.id)
  );
  if (found) {
    return normalizeRolePermissions(found);
  }
  if (DEFAULT_ROLES.some((r) => r.id === roleId)) {
    return getDefaultRolePermissions(roleId);
  }
  return undefined;
};

/**
 * Resolves effective permissions for a user by layering optional per-user overrides
 * (`user.permissionOverrides`) onto the active role's permissions, while strictly
 * clamping Employee accounts so they cannot escalate to Admin/HR modules or team/all scope.
 */
export const resolveUserPermissions = (
  user: User | null,
  roles: SystemRole[],
  rolePermissions: RolePermissions[]
): RolePermissions | undefined => {
  if (!user) return undefined;
  const base = getEffectiveRolePermissions(roles, rolePermissions, user.role);
  if (!base) return undefined;

  const isEmployee = user.role === "Employee";
  const resolved: RolePermissions = JSON.parse(JSON.stringify(base));

  if (user.permissionOverrides) {
    Object.entries(user.permissionOverrides).forEach(([moduleId, override]) => {
      if (!override) return;
      if (isEmployee && EMPLOYEE_BLOCKED_ADMIN_MODULES.has(moduleId)) {
        return; // Anti-escalation: blocked administrative modules can never be unlocked for Employee
      }
      const target = resolved.modulePermissions[moduleId];
      if (!target) return;

      if (typeof override.enabled === "boolean") {
        target.enabled = override.enabled;
      }
      if (override.dataScope) {
        target.dataScope = isEmployee ? "own" : override.dataScope;
      }
      if (override.actions) {
        (
          Object.keys(override.actions) as (keyof ActionPermissions)[]
        ).forEach((actKey) => {
          const val = override.actions?.[actKey];
          if (typeof val === "boolean") {
            target.actions[actKey] = val;
          }
        });
      }
      if (override.submenus) {
        Object.entries(override.submenus).forEach(([subId, val]) => {
          if (typeof val === "boolean" && subId in target.submenus) {
            target.submenus[subId] = val;
          }
        });
      }
      if (override.submenuActions) {
        if (!target.submenuActions) target.submenuActions = {};
        Object.entries(override.submenuActions).forEach(([subId, actMap]) => {
          if (!(subId in target.submenus) || !actMap) return;
          target.submenuActions![subId] = {
            ...(target.submenuActions![subId] || {}),
            ...actMap,
          };
        });
      }
    });
  }

  // Enforce strict anti-escalation clamp for Employee role regardless of stored overrides
  if (isEmployee) {
    EMPLOYEE_BLOCKED_ADMIN_MODULES.forEach((blocked) => {
      if (resolved.modulePermissions[blocked]) {
        resolved.modulePermissions[blocked].enabled = false;
        resolved.modulePermissions[blocked].actions = { ...DEFAULT_ACTIONS };
      }
    });

    Object.keys(resolved.modulePermissions).forEach((mId) => {
      resolved.modulePermissions[mId].dataScope = "own";
      resolved.modulePermissions[mId].actions.manage = false;
    });

    if (resolved.modulePermissions.employees) {
      resolved.modulePermissions.employees.actions.create = false;
      resolved.modulePermissions.employees.actions.edit = false;
      resolved.modulePermissions.employees.actions.delete = false;
      resolved.modulePermissions.employees.actions.approve = false;
    }
    if (resolved.modulePermissions.attendance) {
      resolved.modulePermissions.attendance.actions.create = false;
      resolved.modulePermissions.attendance.actions.edit = false;
      resolved.modulePermissions.attendance.actions.delete = false;
      resolved.modulePermissions.attendance.actions.approve = false;
    }
    if (resolved.modulePermissions.leaves) {
      resolved.modulePermissions.leaves.actions.create = false;
      resolved.modulePermissions.leaves.actions.edit = false;
      resolved.modulePermissions.leaves.actions.delete = false;
      resolved.modulePermissions.leaves.actions.approve = false;
      resolved.modulePermissions.leaves.actions.manage = false;
      resolved.modulePermissions.leaves.submenus = {
        balances: resolved.modulePermissions.leaves.submenus?.balances !== false,
        history: resolved.modulePermissions.leaves.submenus?.history !== false,
      };
    }
    if (resolved.modulePermissions.payroll) {
      resolved.modulePermissions.payroll.actions.create = false;
      resolved.modulePermissions.payroll.actions.edit = false;
      resolved.modulePermissions.payroll.actions.delete = false;
      resolved.modulePermissions.payroll.actions.approve = false;
    }
    if (resolved.modulePermissions.documents) {
      resolved.modulePermissions.documents.actions.create = false;
      resolved.modulePermissions.documents.actions.edit = false;
      resolved.modulePermissions.documents.actions.delete = false;
      resolved.modulePermissions.documents.actions.approve = false;
    }
    if (resolved.modulePermissions.training) {
      resolved.modulePermissions.training.actions.create = false;
      resolved.modulePermissions.training.actions.edit = false;
      resolved.modulePermissions.training.actions.delete = false;
      resolved.modulePermissions.training.actions.approve = false;
      if ("records" in resolved.modulePermissions.training.submenus) {
        resolved.modulePermissions.training.submenus.records = false;
      }
      if ("requests" in resolved.modulePermissions.training.submenus) {
        resolved.modulePermissions.training.submenus.requests = false;
      }
    }
    if (resolved.modulePermissions.requests) {
      resolved.modulePermissions.requests.actions.delete = false;
      resolved.modulePermissions.requests.actions.approve = false;
      if ("review_queue" in resolved.modulePermissions.requests.submenus) {
        resolved.modulePermissions.requests.submenus.review_queue = false;
      }
    }
    if (resolved.modulePermissions.notifications) {
      resolved.modulePermissions.notifications.actions.create = false;
      resolved.modulePermissions.notifications.actions.delete = false;
      resolved.modulePermissions.notifications.actions.approve = false;
    }
    if (resolved.modulePermissions.medical) {
      resolved.modulePermissions.medical.actions.delete = false;
      resolved.modulePermissions.medical.actions.approve = false;
      resolved.modulePermissions.medical.actions.export = false;
      resolved.modulePermissions.medical.actions.print = false;
      resolved.modulePermissions.medical.actions.manage = false;
      if ("policy" in resolved.modulePermissions.medical.submenus) {
        resolved.modulePermissions.medical.submenus.policy = false;
      }
      if ("reports" in resolved.modulePermissions.medical.submenus) {
        resolved.modulePermissions.medical.submenus.reports = false;
      }
    }
    if (resolved.modulePermissions.help) {
      resolved.modulePermissions.help.actions.create = false;
      resolved.modulePermissions.help.actions.edit = false;
      resolved.modulePermissions.help.actions.delete = false;
      resolved.modulePermissions.help.actions.approve = false;
      resolved.modulePermissions.help.actions.export = false;
      resolved.modulePermissions.help.actions.print = false;
    }
  }

  return enforceAdminSafeguard(resolved);
};

export const getSubmenuActionPermission = (
  modulePerm: ModulePermission | undefined,
  submenuId: string | undefined,
  action: keyof ActionPermissions,
  fallback = false
): boolean => {
  if (!modulePerm) return fallback;
  if (!modulePerm.enabled) return false;
  if (submenuId && modulePerm.submenus?.[submenuId] === false) return false;
  if (
    submenuId &&
    modulePerm.submenuActions?.[submenuId] &&
    typeof modulePerm.submenuActions[submenuId][action] === "boolean"
  ) {
    return Boolean(modulePerm.submenuActions[submenuId][action]);
  }
  return Boolean(modulePerm.actions?.[action]);
};

export const isAccountantLimitedEmployeeView = (
  currentUser: User | null | undefined,
  empPerm?: ModulePermission
): boolean => {
  if (!currentUser || currentUser.role !== "Accountant") return false;
  return !empPerm?.actions?.edit && !empPerm?.actions?.manage;
};

export const hasPermission = (
  rolePermissions: RolePermissions | undefined,
  moduleId: string,
  action?: keyof ActionPermissions,
  submenuId?: string
): boolean => {
  if (!rolePermissions) return false;

  const modulePerm = rolePermissions.modulePermissions?.[moduleId];
  if (!modulePerm || !modulePerm.enabled) return false;

  if (submenuId && !modulePerm.submenus?.[submenuId]) return false;

  if (action) {
    if (
      submenuId &&
      modulePerm.submenuActions?.[submenuId] &&
      typeof modulePerm.submenuActions[submenuId][action] === "boolean"
    ) {
      return Boolean(modulePerm.submenuActions[submenuId][action]);
    }
    if (!modulePerm.actions?.[action]) return false;
  }

  return true;
};

export const getModuleDataScope = (
  rolePermissions: RolePermissions | undefined,
  moduleId: string,
  userRole?: string
): DataScope => {
  if (userRole === "Employee") return "own";
  const scope = rolePermissions?.modulePermissions?.[moduleId]?.dataScope;
  if (scope) return scope;
  return getDefaultDataScope(userRole);
};

export const getDepartmentHeadManagedDeptIds = (
  currentUser: User | null,
  departments: Department[],
  employees: Employee[]
): string[] => {
  if (!currentUser || currentUser.role !== "Department Head") return [];
  const emailLower = currentUser.email.trim().toLowerCase();
  const linkedEmp = employees.find(
    (e) =>
      (currentUser.id && e.uid === currentUser.id) ||
      (currentUser.employeeId && e.employeeId === currentUser.employeeId) ||
      e.email.trim().toLowerCase() === emailLower
  );
  const empId = currentUser.employeeId || linkedEmp?.employeeId;

  const headed = departments
    .filter((d) => empId && d.headEmployeeId === empId)
    .map((d) => d.id);

  if (headed.length > 0) return headed;
  return linkedEmp?.departmentId ? [linkedEmp.departmentId] : [];
};

export const resolveOwnEmployeeRecord = (
  currentUser: User | null,
  employees: Employee[]
): Employee | undefined => {
  if (!currentUser) return undefined;
  const normEmail = currentUser.email.trim().toLowerCase();
  return (
    employees.find((e) => !e.isDeleted && Boolean(currentUser.id && e.uid === currentUser.id)) ||
    employees.find(
      (e) => !e.isDeleted && Boolean(currentUser.employeeId && e.employeeId === currentUser.employeeId)
    ) ||
    employees.find((e) => !e.isDeleted && e.email.trim().toLowerCase() === normEmail)
  );
};

export const canAccessEmployeeRecord = (
  currentUser: User | null,
  rolePermissions: RolePermissions | undefined,
  moduleId: string,
  targetEmployeeId: string,
  employees: Employee[],
  departments: Department[]
): boolean => {
  if (!currentUser || !targetEmployeeId) return false;

  const scope = getModuleDataScope(rolePermissions, moduleId, currentUser.role);
  if (scope === "all") return true;

  const ownEmp = resolveOwnEmployeeRecord(currentUser, employees);
  const ownEmpId = currentUser.employeeId || ownEmp?.employeeId;

  if (scope === "own" || currentUser.role === "Employee") {
    return Boolean(ownEmpId && ownEmpId === targetEmployeeId);
  }

  if (scope === "team") {
    if (ownEmpId && ownEmpId === targetEmployeeId) return true;
    const managedDeptIds = getDepartmentHeadManagedDeptIds(
      currentUser,
      departments,
      employees
    );
    const targetEmp = employees.find((e) => e.employeeId === targetEmployeeId);
    return Boolean(targetEmp && managedDeptIds.includes(targetEmp.departmentId));
  }

  return false;
};

export const assertEmployeeRecordAccess = (
  currentUser: User | null,
  rolePermissions: RolePermissions | undefined,
  moduleId: string,
  targetEmployeeId: string,
  employees: Employee[],
  departments: Department[]
): { allowed: boolean; message?: string } => {
  const allowed = canAccessEmployeeRecord(
    currentUser,
    rolePermissions,
    moduleId,
    targetEmployeeId,
    employees,
    departments
  );
  if (!allowed) {
    return { allowed: false, message: UNAUTHORIZED_EMPLOYEE_RECORD_MSG };
  }
  return { allowed: true };
};
