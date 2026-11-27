import React, { useState, useMemo, useEffect } from "react";
import { SystemRole, RolePermissions, ActionPermissions, User, CompanyConfig, DataScope } from "../types";
import {
  APP_MODULES,
  EMPLOYEE_BLOCKED_ADMIN_MODULES,
  getModuleLabelForRole,
  getModuleSubmenusForRole,
} from "../config/permissions";
import {
  DEFAULT_ROLES,
  createEmptyModulePermissions,
  enforceAdminSafeguard,
  getDefaultDataScope,
  getDefaultRolePermissions,
  getSubmenuActionPermission,
  normalizeRolePermissions
} from "../utils/rbacUtils";
import {
  ShieldCheck, Plus, Search, Save, Trash2, AlertTriangle, CheckCircle2,
  Lock, Settings, Users2, X, Info, Edit, Power, RotateCcw
} from "lucide-react";
import ReportPrintButton from "./reports/ReportPrintButton";
import ReportPDFExportButton from "./reports/ReportPDFExportButton";
import { formatReportDateTime, ReportExportPayload } from "../utils/reportBranding";
import { useToast } from "./ui/ToastProvider";
import { FormFieldError, ValidationSummary, fieldInputClass } from "./ui/FormFeedback";
import { validateRoleModalForm, focusFirstInvalidField } from "../utils/validation";

interface RoleMatrixProps {
  roles: SystemRole[];
  rolePermissions: RolePermissions[];
  users?: User[];
  currentUser: User | null;
  companyConfig?: CompanyConfig;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canExport?: boolean;
  canPrint?: boolean;
  onUpdateRoles: (roles: SystemRole[], deletedRoleId?: string) => void;
  onUpdateRolePermissions: (perms: RolePermissions[]) => void;
  onLogAction: (module: string, action: string, record: string, details: string) => void;
}

export default function RoleMatrix({
  roles,
  rolePermissions,
  users = [],
  currentUser,
  companyConfig,
  canCreate = true,
  canEdit = true,
  canDelete = true,
  canExport = true,
  canPrint,
  onUpdateRoles,
  onUpdateRolePermissions,
  onLogAction
}: RoleMatrixProps) {
  const effectiveCanPrint = canPrint ?? canExport;
  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id || "Administrator");
  const [searchTerm, setSearchTerm] = useState("");
  const [roleSearch, setRoleSearch] = useState("");

  const { showSuccess, showError, showInfo } = useToast();

  // Create / Edit Role Modal
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [editingRole, setEditingRole] = useState<SystemRole | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const [roleFieldErrors, setRoleFieldErrors] = useState<Record<string, string>>({});

  // Confirmation & Feedback states
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [confirmDeleteRole, setConfirmDeleteRole] = useState<SystemRole | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  // Local state for the selected role's permissions
  const [localPermissions, setLocalPermissions] = useState<RolePermissions | null>(null);

  const selectedRole = useMemo(() => roles.find(r => r.id === selectedRoleId) || roles[0], [roles, selectedRoleId]);

  useEffect(() => {
    if (!roles.some(r => r.id === selectedRoleId) && roles.length > 0) {
      setSelectedRoleId(roles[0].id);
    }
  }, [roles, selectedRoleId]);

  useEffect(() => {
    if (!selectedRole) {
      setLocalPermissions(null);
      return;
    }
    const perm = rolePermissions.find(p => p.roleId === selectedRole.id);
    if (perm) {
      setLocalPermissions(JSON.parse(JSON.stringify(normalizeRolePermissions(perm))));
    } else {
      setLocalPermissions(getDefaultRolePermissions(selectedRole.id));
    }
    setHasUnsavedChanges(false);
  }, [selectedRole?.id, rolePermissions]);

  const showBanner = (type: "success" | "error" | "info", text: string) => {
    setStatusBanner({ type, text });
    if (type === "error") showError(text);
    else if (type === "success") showSuccess(text);
    else showInfo(text);
    setTimeout(() => {
      setStatusBanner(prev => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const assignedUsersCount = useMemo(() => {
    if (!selectedRole) return 0;
    return users.filter(u => u.role === selectedRole.id || u.role === selectedRole.name).length;
  }, [users, selectedRole]);

  const handleToggleModule = (moduleId: string) => {
    if (!localPermissions || !canEdit) return;
    if (selectedRole?.id === "Administrator" && moduleId === "settings" && localPermissions.modulePermissions[moduleId]?.enabled) {
      showBanner("error", "Safeguard: Administration module access cannot be disabled for the Administrator role.");
      return;
    }

    const updated: RolePermissions = JSON.parse(JSON.stringify(localPermissions));
    const modulePerm = updated.modulePermissions[moduleId];
    if (selectedRole?.id === "Employee" && EMPLOYEE_BLOCKED_ADMIN_MODULES.has(moduleId) && !modulePerm.enabled) {
      showBanner("error", "Safeguard: Administrative modules must remain hidden for the Employee Self-Service role.");
      return;
    }
    modulePerm.enabled = !modulePerm.enabled;

    if (!modulePerm.enabled) {
      Object.keys(modulePerm.submenus).forEach(key => {
        modulePerm.submenus[key] = false;
      });
      modulePerm.submenuActions = {};
      Object.keys(modulePerm.actions).forEach(key => {
        (modulePerm.actions as any)[key] = false;
      });
    } else {
      modulePerm.actions.view = true;
      const modMeta = APP_MODULES.find(m => m.id === moduleId);
      const roleSubmenus = modMeta ? getModuleSubmenusForRole(modMeta, selectedRole?.id) : [];
      if (roleSubmenus.length > 0) {
        const anySubEnabled = Object.values(modulePerm.submenus).some(Boolean);
        if (!anySubEnabled) {
          modulePerm.submenus[roleSubmenus[0].id] = true;
        }
      }
    }

    setLocalPermissions(updated);
    setHasUnsavedChanges(true);
  };

  const handleToggleSubmenu = (moduleId: string, submenuId: string) => {
    if (!localPermissions || !canEdit) return;
    if (
      selectedRole?.id === "Administrator" &&
      moduleId === "settings" &&
      (submenuId === "roles" || submenuId === "users") &&
      localPermissions.modulePermissions[moduleId]?.submenus[submenuId]
    ) {
      showBanner("error", "Safeguard: Administrators must retain access to Roles & Permissions and User Management.");
      return;
    }

    const updated: RolePermissions = JSON.parse(JSON.stringify(localPermissions));
    const modPerm = updated.modulePermissions[moduleId];
    const nextVal = !modPerm.submenus[submenuId];
    modPerm.submenus[submenuId] = nextVal;

    if (nextVal) {
      modPerm.enabled = true;
      modPerm.actions.view = true;
      if (modPerm.submenuActions?.[submenuId]?.view === false) {
        modPerm.submenuActions[submenuId].view = true;
      }
    } else if (modPerm.submenuActions?.[submenuId]) {
      delete modPerm.submenuActions[submenuId];
    }

    setLocalPermissions(updated);
    setHasUnsavedChanges(true);
  };

  const handleToggleAction = (moduleId: string, action: keyof ActionPermissions) => {
    if (!localPermissions || !canEdit) return;
    if (
      selectedRole?.id === "Administrator" &&
      moduleId === "settings" &&
      (action === "view" || action === "edit" || action === "manage") &&
      localPermissions.modulePermissions[moduleId]?.actions[action]
    ) {
      showBanner("error", "Safeguard: Administrators must retain View, Edit, and Manage permissions for Administration.");
      return;
    }

    const updated: RolePermissions = JSON.parse(JSON.stringify(localPermissions));
    const modPerm = updated.modulePermissions[moduleId];
    const nextVal = !modPerm.actions[action];
    modPerm.actions[action] = nextVal;

    if (nextVal) {
      modPerm.enabled = true;
      if (action !== "view") {
        modPerm.actions.view = true;
      }
    }

    // Clear explicit submenu override for this action so submenu follows module toggle cleanly unless customized later
    if (modPerm.submenuActions) {
      Object.keys(modPerm.submenuActions).forEach(subId => {
        if (modPerm.submenuActions?.[subId] && action in modPerm.submenuActions[subId]) {
          delete modPerm.submenuActions[subId][action];
        }
      });
    }

    setLocalPermissions(updated);
    setHasUnsavedChanges(true);
  };

  const handleToggleSubmenuAction = (moduleId: string, submenuId: string, action: keyof ActionPermissions) => {
    if (!localPermissions || !canEdit) return;
    if (
      selectedRole?.id === "Administrator" &&
      moduleId === "settings" &&
      (submenuId === "roles" || submenuId === "users") &&
      (action === "view" || action === "edit" || action === "manage") &&
      getSubmenuActionPermission(localPermissions.modulePermissions[moduleId], submenuId, action)
    ) {
      showBanner("error", "Safeguard: Administrators must retain full management access to Roles & User Management.");
      return;
    }

    const updated: RolePermissions = JSON.parse(JSON.stringify(localPermissions));
    const modPerm = updated.modulePermissions[moduleId];
    const currentEffective = getSubmenuActionPermission(modPerm, submenuId, action);
    const nextVal = !currentEffective;

    if (!modPerm.submenuActions) modPerm.submenuActions = {};
    if (!modPerm.submenuActions[submenuId]) modPerm.submenuActions[submenuId] = {};

    modPerm.submenuActions[submenuId][action] = nextVal;

    if (nextVal) {
      modPerm.enabled = true;
      modPerm.submenus[submenuId] = true;
      modPerm.actions.view = true;
      if (action !== "view") {
        modPerm.submenuActions[submenuId].view = true;
      }
    } else if (action === "view") {
      modPerm.submenus[submenuId] = false;
      (["create", "edit", "delete", "approve", "export", "print", "manage"] as (keyof ActionPermissions)[]).forEach(a => {
        modPerm.submenuActions![submenuId][a] = false;
      });
    }

    setLocalPermissions(updated);
    setHasUnsavedChanges(true);
  };

  const handleResetRoleDefaults = () => {
    if (!selectedRole || !canEdit) return;
    const defaults = getDefaultRolePermissions(selectedRole.id);
    setLocalPermissions(JSON.parse(JSON.stringify(defaults)));
    setHasUnsavedChanges(true);
    showBanner("info", `Loaded standard default permissions for "${selectedRole.name}". Click Save or Save & Apply to apply.`);
  };

  const handleChangeDataScope = (moduleId: string, scope: DataScope) => {
    if (!localPermissions || !canEdit) return;
    if (selectedRole?.id === "Employee" && scope !== "own") {
      showBanner("error", "Safeguard: Employee role data access scope is strictly locked to Own Records Only.");
      return;
    }
    const updated: RolePermissions = JSON.parse(JSON.stringify(localPermissions));
    updated.modulePermissions[moduleId].dataScope = scope;
    setLocalPermissions(updated);
    setHasUnsavedChanges(true);
  };

  const handleSelectAllActions = (type: "all" | "view" | "edit" | "none") => {
    if (!localPermissions || !canEdit) return;
    const updated: RolePermissions = JSON.parse(JSON.stringify(localPermissions));

    Object.keys(updated.modulePermissions).forEach(moduleId => {
      const module = updated.modulePermissions[moduleId];
      module.submenuActions = {};
      if (type === "none") {
        module.enabled = false;
        Object.keys(module.actions).forEach(a => ((module.actions as any)[a] = false));
        Object.keys(module.submenus).forEach(s => (module.submenus[s] = false));
      } else {
        module.enabled = true;
        module.actions.view = true;
        if (type === "all") {
          Object.keys(module.actions).forEach(a => ((module.actions as any)[a] = true));
          Object.keys(module.submenus).forEach(s => (module.submenus[s] = true));
        } else if (type === "edit") {
          module.actions.edit = true;
          module.actions.create = true;
        }
      }
    });

    const safeguarded = selectedRole?.id === "Administrator" ? enforceAdminSafeguard(updated) : updated;
    setLocalPermissions(safeguarded);
    setHasUnsavedChanges(true);
  };

  const handleCopyFromRole = (fromRoleId: string) => {
    if (!localPermissions || !canEdit || !fromRoleId) return;
    const fromPerm = rolePermissions.find(p => p.roleId === fromRoleId) || getDefaultRolePermissions(fromRoleId);
    const sourceRole = roles.find(r => r.id === fromRoleId);

    const updated: RolePermissions = {
      ...localPermissions,
      modulePermissions: JSON.parse(JSON.stringify(normalizeRolePermissions(fromPerm).modulePermissions))
    };

    const safeguarded = selectedRole?.id === "Administrator" ? enforceAdminSafeguard(updated) : updated;
    setLocalPermissions(safeguarded);
    setHasUnsavedChanges(true);
    showBanner("info", `Copied permission template from "${sourceRole?.name || fromRoleId}". Click "Save & Apply" to commit.`);
  };

  const handleCancelChanges = () => {
    if (!selectedRole) return;
    const saved = rolePermissions.find(p => p.roleId === selectedRole.id);
    setLocalPermissions(saved ? JSON.parse(JSON.stringify(normalizeRolePermissions(saved))) : getDefaultRolePermissions(selectedRole.id));
    setHasUnsavedChanges(false);
    showBanner("info", "Unsaved permission edits discarded.");
  };

  const executeSavePermissions = () => {
    if (!localPermissions || !selectedRole || !canEdit) return;

    setIsSaving(true);
    const timestamp = new Date().toISOString();
    const baseClean: RolePermissions = {
      ...localPermissions,
      essMigrated: selectedRole.id === "Employee" ? true : localPermissions.essMigrated,
      updatedAt: timestamp,
      updatedBy: currentUser?.email || "Admin",
    };
    const cleanPerm = selectedRole.id === "Administrator"
      ? enforceAdminSafeguard(baseClean)
      : baseClean;

    const existsInList = rolePermissions.some(p => p.roleId === selectedRole.id);
    const updatedPerms = existsInList
      ? rolePermissions.map(p => (p.roleId === selectedRole.id ? cleanPerm : p))
      : [...rolePermissions, cleanPerm];

    const updatedRoles = roles.map(r =>
      r.id === selectedRole.id ? { ...r, updatedDate: timestamp.split("T")[0] } : r
    );

    onUpdateRolePermissions(updatedPerms);
    onUpdateRoles(updatedRoles);
    onLogAction(
      "Security",
      "Update Role Permissions",
      selectedRole.name,
      `Applied dynamic RBAC matrix changes for role "${selectedRole.name}" (${Object.values(cleanPerm.modulePermissions).filter((m: any) => m?.enabled).length} modules enabled)`
    );

    setConfirmSaveOpen(false);
    setIsSaving(false);
    setHasUnsavedChanges(false);
    showBanner("success", `Permissions for "${selectedRole.name}" saved and applied immediately across the system.`);
  };

  const handleOpenCreateModal = () => {
    setEditingRole(null);
    setRoleName("");
    setRoleDesc("");
    setRoleFieldErrors({});
    setShowRoleModal(true);
  };

  const handleOpenEditModal = (role: SystemRole) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleDesc(role.description);
    setRoleFieldErrors({});
    setShowRoleModal(true);
  };

  const handleSaveRoleModal = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateRoleModalForm(
      { editingRole, roleName, roleDesc },
      roles
    );
    if (!check.valid) {
      setRoleFieldErrors(check.errors);
      focusFirstInvalidField(check.errors);
      return;
    }
    setRoleFieldErrors({});

    const today = new Date().toISOString().split("T")[0];

    if (editingRole) {
      const updatedName = editingRole.isSystem ? editingRole.name : roleName.trim();
      const updatedRoles = roles.map(r =>
        r.id === editingRole.id
          ? { ...r, name: updatedName, description: roleDesc.trim(), updatedDate: today }
          : r
      );
      onUpdateRoles(updatedRoles);
      onLogAction("Security", "Edit Role", updatedName, `Updated role metadata for "${updatedName}"`);
      setShowRoleModal(false);
      setEditingRole(null);
      showBanner("success", `Role "${updatedName}" updated.`);
      return;
    }

    const candidateName = roleName.trim();
    const candidateId = candidateName.replace(/[^a-zA-Z0-9_\- ]/g, "").replace(/\s+/g, "_");

    const newRole: SystemRole = {
      id: candidateId,
      name: candidateName,
      description: roleDesc.trim() || `Custom system role: ${candidateName}`,
      status: "Active",
      isSystem: false,
      createdDate: today,
      updatedDate: today
    };

    const newPerm: RolePermissions = {
      id: newRole.id,
      roleId: newRole.id,
      modulePermissions: createEmptyModulePermissions(newRole.id),
      updatedBy: currentUser?.email || "Admin",
      updatedAt: new Date().toISOString()
    };

    onUpdateRoles([...roles, newRole]);
    onUpdateRolePermissions([...rolePermissions, newPerm]);
    onLogAction("Security", "Create Role", newRole.name, `Created custom system role "${newRole.name}" with zero default permissions`);

    setSelectedRoleId(newRole.id);
    setShowRoleModal(false);
    setRoleName("");
    setRoleDesc("");
    showBanner("success", `Custom role "${newRole.name}" created. Configure its module permissions below.`);
  };

  const handleToggleRoleStatus = (role: SystemRole) => {
    if (!canEdit) return;
    if (role.id === "Administrator") {
      showBanner("error", "Safeguard: The Administrator system role cannot be deactivated.");
      return;
    }
    if (currentUser?.role === role.id || currentUser?.role === role.name) {
      showBanner("error", "Safeguard: You cannot deactivate the role assigned to your own active session.");
      return;
    }

    const nextStatus: "Active" | "Inactive" = role.status === "Active" ? "Inactive" : "Active";
    const updatedRoles = roles.map(r =>
      r.id === role.id ? { ...r, status: nextStatus, updatedDate: new Date().toISOString().split("T")[0] } : r
    );
    onUpdateRoles(updatedRoles);
    onLogAction(
      "Security",
      nextStatus === "Active" ? "Activate Role" : "Deactivate Role",
      role.name,
      `Set role "${role.name}" status to ${nextStatus}`
    );
    showBanner("info", `Role "${role.name}" is now ${nextStatus}.`);
  };

  const handleDeleteCustomRole = (role: SystemRole) => {
    if (!canDelete) return;
    if (role.isSystem) {
      showBanner("error", "Core system roles cannot be deleted.");
      return;
    }
    const inUseCount = users.filter(u => u.role === role.id || u.role === role.name).length;
    if (inUseCount > 0) {
      showBanner("error", `Cannot delete "${role.name}": ${inUseCount} user account(s) are currently assigned to this role. Reassign them first.`);
      return;
    }

    const remainingRoles = roles.filter(r => r.id !== role.id);
    const remainingPerms = rolePermissions.filter(p => p.roleId !== role.id);
    onUpdateRoles(remainingRoles, role.id);
    onUpdateRolePermissions(remainingPerms);
    onLogAction("Security", "Delete Role", role.name, `Deleted custom role "${role.name}"`);
    setConfirmDeleteRole(null);
    setSelectedRoleId(remainingRoles[0]?.id || "Administrator");
    showBanner("success", `Custom role "${role.name}" deleted.`);
  };

  const enabledModulesCount = useMemo(() => {
    if (!localPermissions) return 0;
    return Object.values(localPermissions.modulePermissions).filter((m: any) => m?.enabled).length;
  }, [localPermissions]);

  const filteredModules = APP_MODULES.filter(m => {
    const label = getModuleLabelForRole(m, selectedRole?.id);
    const subs = getModuleSubmenusForRole(m, selectedRole?.id);
    return (
      label.toLowerCase().includes(searchTerm.toLowerCase()) ||
      m.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      subs.some(s => s.name.toLowerCase().includes(searchTerm.toLowerCase()))
    );
  });

  const visibleRoles = roles.filter(r =>
    r.name.toLowerCase().includes(roleSearch.toLowerCase()) ||
    r.description.toLowerCase().includes(roleSearch.toLowerCase())
  );

  const buildRoleMatrixReportPayload = (): ReportExportPayload => {
    const activePerm = localPermissions || (selectedRole ? getDefaultRolePermissions(selectedRole.id) : null);
    const activeRolesCount = roles.filter(r => r.status === "Active").length;

    const roleRows = roles.map(r => {
      const rp = rolePermissions.find(p => p.roleId === r.id) || getDefaultRolePermissions(r.id);
      const norm = normalizeRolePermissions(rp);
      const enabledCount = Object.values(norm.modulePermissions).filter((m: any) => m?.enabled).length;
      const userCount = users.filter(u => u.role === r.id || u.role === r.name).length;
      return [
        r.name,
        r.isSystem ? "System Role" : "Custom Role",
        r.status,
        userCount,
        `${enabledCount} / ${APP_MODULES.length}`,
        r.updatedDate || r.createdDate || "-"
      ];
    });

    const matrixRows = selectedRole && activePerm
      ? APP_MODULES.map(mod => {
          const mp = activePerm.modulePermissions[mod.id];
          const subs = getModuleSubmenusForRole(mod, selectedRole.id);
          const enabledSubs = subs
            .filter(s => mp?.submenus?.[s.id] !== false)
            .map(s => s.name);
          const scopeLabel = mp?.dataScope || getDefaultDataScope(selectedRole.id);
          return [
            getModuleLabelForRole(mod, selectedRole.id),
            mp?.enabled ? "Enabled" : "Disabled",
            scopeLabel.toUpperCase(),
            subs.length === 0 ? "Standard" : enabledSubs.length > 0 ? enabledSubs.join(", ") : "None",
            mp?.actions.view ? "Yes" : "No",
            mp?.actions.create ? "Yes" : "No",
            mp?.actions.edit ? "Yes" : "No",
            mp?.actions.delete ? "Yes" : "No",
            mp?.actions.approve ? "Yes" : "No",
            mp?.actions.export ? "Yes" : "No",
            mp?.actions.print ? "Yes" : "No",
            mp?.actions.manage ? "Yes" : "No"
          ];
        })
      : [];

    return {
      reportTitle: "User Roles & Access Permissions Matrix Report",
      reportSubtitle: selectedRole
        ? `System Roles Summary & Module Permission Matrix (${selectedRole.name})`
        : "System Roles & Dynamic RBAC Authorization Register",
      filePrefix: "User_And_Role_Permissions_Report",
      generatedAt: formatReportDateTime(),
      generatedBy: currentUser?.fullName || currentUser?.email || "Administrator",
      orientation: "landscape",
      summaryMetrics: [
        { label: "Total Roles", value: String(roles.length) },
        { label: "Active Roles", value: String(activeRolesCount) },
        { label: "Assigned Users", value: String(users.length) },
        { label: "Selected Role", value: selectedRole?.name || "-" }
      ],
      columns: [
        { header: "Role Name", align: "left" },
        { header: "Type", align: "center" },
        { header: "Status", align: "center" },
        { header: "Assigned Users", align: "center" },
        { header: "Enabled Modules", align: "center" },
        { header: "Last Updated", align: "left" }
      ],
      rows: roleRows,
      additionalTables: selectedRole && activePerm
        ? [
            {
              title: `Permission Matrix Detail: ${selectedRole.name}`,
              columns: [
                { header: "Module", align: "left" },
                { header: "Access", align: "center" },
                { header: "Data Scope", align: "center" },
                { header: "Enabled Submenus", align: "left" },
                { header: "View", align: "center" },
                { header: "Create", align: "center" },
                { header: "Edit", align: "center" },
                { header: "Delete", align: "center" },
                { header: "Approve", align: "center" },
                { header: "Export", align: "center" },
                { header: "Print", align: "center" },
                { header: "Manage", align: "center" }
              ],
              rows: matrixRows
            }
          ]
        : undefined
    };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary-custom" />
            Roles &amp; Permissions Matrix
          </h2>
          <p className="text-xs text-slate-500 font-medium">
            Configure dynamic module, submenu, and action permissions per role. Saved changes apply immediately.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {effectiveCanPrint && (
            <ReportPrintButton
              printData={buildRoleMatrixReportPayload}
              companyConfig={companyConfig}
              label="Print"
            />
          )}
          {canExport && (
            <ReportPDFExportButton
              reportData={buildRoleMatrixReportPayload}
              companyConfig={companyConfig}
              label="Export PDF"
            />
          )}
          {canEdit && (
            <>
              {canCreate && (
                <button
                  type="button"
                  onClick={handleOpenCreateModal}
                  className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-lg hover:bg-slate-50 flex items-center gap-1.5 shadow-xs"
                >
                  <Plus className="h-4 w-4" />
                  New Role
                </button>
              )}
              {selectedRole && DEFAULT_ROLES.some(dr => dr.id === selectedRole.id) && (
                <button
                  type="button"
                  onClick={handleResetRoleDefaults}
                  className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 text-xs font-bold rounded-lg hover:bg-slate-50 flex items-center gap-1.5"
                  title="Reset role matrix to system defaults"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Defaults
                </button>
              )}
              {hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={handleCancelChanges}
                  className="px-3 py-1.5 bg-slate-100 border border-slate-200 text-slate-600 text-xs font-bold rounded-lg hover:bg-slate-200 flex items-center gap-1.5"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={executeSavePermissions}
                disabled={!hasUnsavedChanges || isSaving}
                className="px-3.5 py-1.5 bg-white border border-primary-custom text-primary-custom text-xs font-black rounded-lg hover:bg-blue-50 flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Save
              </button>
              <button
                type="button"
                onClick={() => setConfirmSaveOpen(true)}
                disabled={!hasUnsavedChanges || isSaving}
                className="px-4 py-1.5 bg-primary-custom text-white text-xs font-black rounded-lg hover:opacity-95 flex items-center gap-1.5 shadow-md disabled:opacity-50"
              >
                {isSaving ? <Settings className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Save &amp; Apply
              </button>
            </>
          )}
        </div>
      </div>

      {statusBanner && (
        <div
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-3 ${
            statusBanner.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : statusBanner.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-sky-50 border-sky-200 text-sky-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : statusBanner.type === "error" ? (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            ) : (
              <Info className="h-4 w-4 text-sky-600 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button type="button" onClick={() => setStatusBanner(null)} className="opacity-60 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {hasUnsavedChanges && (
        <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-amber-800 text-xs font-bold">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            <span>Unsaved permission changes for "{selectedRole?.name}".</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button type="button" onClick={handleCancelChanges} className="text-[10px] font-bold uppercase text-slate-600 hover:underline">
              Discard
            </button>
            <button type="button" onClick={() => setConfirmSaveOpen(true)} className="text-[10px] font-black uppercase text-amber-900 underline">
              Review &amp; Apply
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Role List Sidebar */}
        <div className="lg:col-span-3 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-500">System Roles ({roles.length})</h3>
              <Users2 className="h-4 w-4 text-slate-400" />
            </div>
            <div className="p-2 border-b border-slate-100">
              <input
                type="text"
                placeholder="Filter roles..."
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-medium focus:bg-white"
              />
            </div>
            <div className="p-2 space-y-1 max-h-[360px] overflow-y-auto">
              {visibleRoles.map(role => (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => setSelectedRoleId(role.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between transition-all ${
                    selectedRole?.id === role.id
                      ? "bg-primary-custom text-white shadow-md font-bold"
                      : "text-slate-600 hover:bg-slate-50 font-medium"
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <span className="text-xs truncate block">{role.name}</span>
                    {role.status === "Inactive" && (
                      <span className={`text-[9px] uppercase font-bold ${selectedRole?.id === role.id ? "text-amber-200" : "text-rose-500"}`}>
                        Inactive
                      </span>
                    )}
                  </div>
                  {role.isSystem && (
                    <Lock className={`h-3 w-3 shrink-0 ${selectedRole?.id === role.id ? "text-white/60" : "text-slate-300"}`} />
                  )}
                </button>
              ))}
            </div>
          </div>

          {selectedRole && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-[10px] font-black uppercase text-slate-400">Role Summary</h4>
                {canEdit && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleOpenEditModal(selectedRole)}
                      className="p-1 text-slate-500 hover:text-primary-custom bg-white border border-slate-200 rounded"
                      title="Edit Role Details"
                    >
                      <Edit className="h-3 w-3" />
                    </button>
                    {selectedRole.id !== "Administrator" && (
                      <button
                        type="button"
                        onClick={() => handleToggleRoleStatus(selectedRole)}
                        className={`p-1 bg-white border border-slate-200 rounded ${
                          selectedRole.status === "Active" ? "text-emerald-600 hover:text-rose-600" : "text-rose-600 hover:text-emerald-600"
                        }`}
                        title={selectedRole.status === "Active" ? "Deactivate Role" : "Activate Role"}
                      >
                        <Power className="h-3 w-3" />
                      </button>
                    )}
                    {canDelete && !selectedRole.isSystem && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteRole(selectedRole)}
                        className="p-1 text-slate-400 hover:text-rose-600 bg-white border border-slate-200 rounded"
                        title="Delete Custom Role"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div>
                <p className="text-xs font-bold text-slate-800">{selectedRole.name}</p>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{selectedRole.description}</p>
              </div>

              <div className="pt-2 border-t border-slate-200 flex flex-col gap-2">
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-400 font-bold uppercase">Status</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold uppercase ${
                      selectedRole.status === "Active" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                    }`}
                  >
                    {selectedRole.status}
                  </span>
                </div>
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-400 font-bold uppercase">Assigned Users</span>
                  <span className="text-slate-700 font-bold">{assignedUsersCount}</span>
                </div>
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-400 font-bold uppercase">Enabled Modules</span>
                  <span className="text-slate-700 font-bold">{enabledModulesCount} / {APP_MODULES.length}</span>
                </div>
                {localPermissions && (
                  <div className="flex justify-between items-center text-[10px]">
                    <span className="text-slate-400 font-bold uppercase">Last Updated</span>
                    <span className="text-slate-600 font-medium">{new Date(localPermissions.updatedAt).toLocaleDateString()}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Permission Matrix */}
        <div className="lg:col-span-9 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs flex flex-col">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row justify-between gap-4">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter modules or submenus..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-primary-custom"
                />
              </div>
              {canEdit && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
                  <div className="flex items-center gap-1 shrink-0">
                    <button type="button" onClick={() => handleSelectAllActions("view")} className="px-2 py-1 bg-white border rounded text-[10px] font-bold text-slate-600 hover:bg-slate-50">All View</button>
                    <button type="button" onClick={() => handleSelectAllActions("edit")} className="px-2 py-1 bg-white border rounded text-[10px] font-bold text-slate-600 hover:bg-slate-50">All Edit</button>
                    <button type="button" onClick={() => handleSelectAllActions("all")} className="px-2 py-1 bg-white border rounded text-[10px] font-bold text-primary-custom hover:bg-blue-50 border-primary-custom">Select All</button>
                    <button type="button" onClick={() => handleSelectAllActions("none")} className="px-2 py-1 bg-white border rounded text-[10px] font-bold text-rose-600 hover:bg-rose-50 border-rose-200">Clear All</button>
                  </div>
                  <div className="h-6 w-px bg-slate-300 mx-1 shrink-0" />
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-bold text-slate-400 uppercase">Copy From:</span>
                    <select
                      onChange={(e) => handleCopyFromRole(e.target.value)}
                      value=""
                      className="text-[10px] font-bold bg-white border rounded px-2 py-1 outline-none"
                    >
                      <option value="" disabled>Choose role</option>
                      {roles.filter(r => r.id !== selectedRole?.id).map(r => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[980px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-400">
                    <th className="px-6 py-3 w-[30%]">Module &amp; Submenu Hierarchy</th>
                    <th className="px-2.5 py-3 text-center">Scope</th>
                    <th className="px-2 py-3 text-center">View</th>
                    <th className="px-2 py-3 text-center">Create</th>
                    <th className="px-2 py-3 text-center">Edit</th>
                    <th className="px-2 py-3 text-center">Delete</th>
                    <th className="px-2 py-3 text-center">Approve</th>
                    <th className="px-2 py-3 text-center">Export</th>
                    <th className="px-2 py-3 text-center">Print</th>
                    <th className="px-2 py-3 text-center">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredModules.map(module => {
                    const localModule = localPermissions?.modulePermissions[module.id];
                    if (!localModule) return null;
                    const moduleLabel = getModuleLabelForRole(module, selectedRole?.id);
                    const roleSubmenus = getModuleSubmenusForRole(module, selectedRole?.id);
                    const isEmpBlocked = selectedRole?.id === "Employee" && EMPLOYEE_BLOCKED_ADMIN_MODULES.has(module.id);
                    const currentScope = selectedRole?.id === "Employee"
                      ? "own"
                      : (localModule.dataScope || getDefaultDataScope(selectedRole?.id));
                    const actionList: (keyof ActionPermissions)[] = [
                      "view",
                      "create",
                      "edit",
                      "delete",
                      "approve",
                      "export",
                      "print",
                      "manage"
                    ];

                    return (
                      <React.Fragment key={module.id}>
                        <tr className={`group transition-colors ${localModule.enabled ? "bg-white" : "bg-slate-50/50"}`}>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                checked={localModule.enabled}
                                disabled={!canEdit || isEmpBlocked}
                                onChange={() => handleToggleModule(module.id)}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-primary-custom focus:ring-primary-custom disabled:opacity-50"
                              />
                              <div>
                                <span className={`text-xs font-bold block ${localModule.enabled ? "text-slate-800" : "text-slate-400"}`}>
                                  {moduleLabel}
                                </span>
                                {moduleLabel !== module.name && (
                                  <span className="text-[10px] text-slate-400 font-medium">
                                    System Module: {module.name}
                                  </span>
                                )}
                                {isEmpBlocked && (
                                  <span className="text-[9px] text-rose-500 font-bold uppercase block">
                                    Hidden for Employee Self-Service
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-2.5 py-4 text-center">
                            <select
                              value={currentScope}
                              disabled={!localModule.enabled || !canEdit || selectedRole?.id === "Employee"}
                              onChange={(e) => handleChangeDataScope(module.id, e.target.value as DataScope)}
                              className="text-[10px] font-bold bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-700 disabled:opacity-50"
                            >
                              <option value="own">Own Only</option>
                              <option value="team">Team / Dept</option>
                              <option value="all">All Company</option>
                            </select>
                          </td>
                          {actionList.map(action => (
                            <td key={action} className="px-2 py-4 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(localModule.actions[action])}
                                disabled={!localModule.enabled || !canEdit || isEmpBlocked}
                                onChange={() => handleToggleAction(module.id, action)}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-primary-custom focus:ring-primary-custom disabled:opacity-30"
                              />
                            </td>
                          ))}
                        </tr>
                        {roleSubmenus.length > 0 && localModule.enabled && (
                          roleSubmenus.map(sub => {
                            const subEnabled = Boolean(localModule.submenus[sub.id]);
                            return (
                              <tr key={sub.id} className="bg-slate-50/40 border-l-4 border-l-primary-custom/20">
                                <td className="px-11 py-2">
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="checkbox"
                                      checked={subEnabled}
                                      disabled={!canEdit || isEmpBlocked}
                                      onChange={() => handleToggleSubmenu(module.id, sub.id)}
                                      className="h-3 w-3 rounded border-slate-300 text-primary-custom focus:ring-primary-custom disabled:opacity-50"
                                    />
                                    <span className={`text-[11px] font-semibold ${subEnabled ? "text-slate-700" : "text-slate-400"}`}>
                                      {sub.name}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 text-center text-[9px] font-bold uppercase text-slate-400">
                                  Submenu
                                </td>
                                {actionList.map(action => {
                                  const subActVal = getSubmenuActionPermission(localModule, sub.id, action);
                                  const hasExplicit = localModule.submenuActions?.[sub.id]?.[action] !== undefined;
                                  return (
                                    <td key={action} className="px-2 py-2 text-center">
                                      <input
                                        type="checkbox"
                                        checked={subEnabled && subActVal}
                                        disabled={!canEdit || isEmpBlocked || (!subEnabled && action !== "view")}
                                        onChange={() => handleToggleSubmenuAction(module.id, sub.id, action)}
                                        title={`${sub.name} — ${action.toUpperCase()}${hasExplicit ? " (Custom)" : " (Inherited)"}`}
                                        className={`h-3 w-3 rounded border-slate-300 focus:ring-primary-custom disabled:opacity-25 ${
                                          hasExplicit ? "accent-emerald-600 text-emerald-600" : "text-primary-custom"
                                        }`}
                                      />
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Create / Edit Role Modal */}
      {showRoleModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-primary-custom p-4 flex items-center justify-between text-white">
              <h3 className="font-black text-sm uppercase tracking-wider">
                {editingRole ? `Edit Role: ${editingRole.name}` : "Create New System Role"}
              </h3>
              <button type="button" onClick={() => setShowRoleModal(false)} className="hover:bg-white/20 rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRoleModal} noValidate className="p-6 space-y-4">
              {Object.keys(roleFieldErrors).length > 0 && (
                <ValidationSummary errors={roleFieldErrors} />
              )}
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-slate-400">Role Name <span className="text-rose-500">*</span></label>
                <input
                  data-field="roleName"
                  autoFocus
                  disabled={Boolean(editingRole?.isSystem)}
                  type="text"
                  value={roleName}
                  onChange={(e) => {
                    setRoleName(e.target.value);
                    if (roleFieldErrors.roleName) setRoleFieldErrors(p => ({ ...p, roleName: "" }));
                  }}
                  placeholder="e.g. Finance Officer"
                  className={fieldInputClass(Boolean(roleFieldErrors.roleName), "w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:bg-white focus:ring-2 focus:ring-primary-custom disabled:opacity-60")}
                />
                <FormFieldError error={roleFieldErrors.roleName} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black uppercase text-slate-400">Description <span className="text-rose-500">*</span></label>
                <textarea
                  data-field="roleDesc"
                  rows={3}
                  value={roleDesc}
                  onChange={(e) => {
                    setRoleDesc(e.target.value);
                    if (roleFieldErrors.roleDesc) setRoleFieldErrors(p => ({ ...p, roleDesc: "" }));
                  }}
                  placeholder="Describe the responsibilities of this role..."
                  className={fieldInputClass(Boolean(roleFieldErrors.roleDesc), "w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-primary-custom")}
                />
                <FormFieldError error={roleFieldErrors.roleDesc} />
              </div>
              {!editingRole && (
                <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex gap-3">
                  <Info className="h-5 w-5 text-amber-500 shrink-0" />
                  <p className="text-[10px] text-amber-800 leading-relaxed font-medium">
                    New roles are created with <strong>zero permissions</strong> by default. Configure their access matrix or copy from an existing role after creation.
                  </p>
                </div>
              )}
              <div className="pt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowRoleModal(false)}
                  className="flex-1 py-2 text-xs font-black text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 text-xs font-black text-white bg-primary-custom hover:bg-blue-900 rounded-xl shadow-md shadow-blue-900/20 transition-all"
                >
                  {editingRole ? "Save Role" : "Create Role"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Modal Before Saving Permissions */}
      {confirmSaveOpen && selectedRole && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="bg-primary-custom p-4 flex items-center justify-between text-white">
              <h3 className="font-black text-sm uppercase tracking-wider">Confirm Permission Update</h3>
              <button type="button" onClick={() => setConfirmSaveOpen(false)} className="hover:bg-white/20 rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs text-slate-700">
              <p className="leading-relaxed">
                You are about to update the dynamic access permissions for role{" "}
                <strong className="text-slate-900">{selectedRole.name}</strong> ({enabledModulesCount} of {APP_MODULES.length} modules enabled).
              </p>
              <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl text-[11px] text-amber-900 font-medium">
                These changes will take effect immediately for {assignedUsersCount} assigned user(s), updating navigation menus, route access, and action controls.
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmSaveOpen(false)}
                  className="flex-1 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeSavePermissions}
                  className="flex-1 py-2 text-xs font-black text-white bg-primary-custom hover:opacity-95 rounded-xl shadow-sm"
                >
                  Confirm &amp; Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Custom Role Confirmation Modal */}
      {confirmDeleteRole && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="bg-rose-600 p-4 flex items-center justify-between text-white">
              <h3 className="font-black text-sm uppercase tracking-wider">Delete Custom Role</h3>
              <button type="button" onClick={() => setConfirmDeleteRole(null)} className="hover:bg-white/20 rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs text-slate-700">
              <p>
                Are you sure you want to permanently delete the role <strong>{confirmDeleteRole.name}</strong> and its permission matrix?
              </p>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteRole(null)}
                  className="flex-1 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteCustomRole(confirmDeleteRole)}
                  className="flex-1 py-2 text-xs font-black text-white bg-rose-600 hover:bg-rose-700 rounded-xl"
                >
                  Delete Role
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
