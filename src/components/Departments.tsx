import React, { useState } from "react";
import { Department, Employee, User, ModulePermission, CompanyConfig } from "../types";
import { getDepartmentHeadManagedDeptIds } from "../utils/rbacUtils";
import { formatReportDateTime, ReportExportPayload } from "../utils/reportBranding";
import ReportPrintButton from "./reports/ReportPrintButton";
import ReportPDFExportButton from "./reports/ReportPDFExportButton";
import { Plus, Search, Landmark, Edit, Trash2, X, Save, AlertTriangle } from "lucide-react";
import { useToast, ConfirmDialog } from "./ui/ToastProvider";
import { FormFieldError, ValidationSummary, fieldInputClass } from "./ui/FormFeedback";
import { validateDepartmentForm, focusFirstInvalidField } from "../utils/validation";

interface DepartmentsProps {
  departments: Department[];
  employees: Employee[];
  companyConfig?: CompanyConfig;
  currentUser: User | null;
  permissions?: ModulePermission;
  onAddDepartment: (dept: Department) => boolean;
  onUpdateDepartment: (dept: Department) => void;
  onDeleteDepartment: (id: string) => boolean;
  onLogAction: (module: string, action: string, record: string, details: string) => void;
}

export default function Departments({
  departments,
  employees,
  companyConfig,
  currentUser,
  permissions,
  onAddDepartment,
  onUpdateDepartment,
  onDeleteDepartment,
  onLogAction
}: DepartmentsProps) {
  const canCreate = permissions ? permissions.actions.create : currentUser?.role !== "Auditor";
  const canEdit = permissions ? permissions.actions.edit : currentUser?.role !== "Auditor";
  const canDelete = permissions ? permissions.actions.delete : currentUser?.role !== "Auditor";
  const canExport = permissions ? permissions.actions.export : true;
  const canPrint = permissions ? permissions.actions.print : canExport;
  const isDeptHead = currentUser?.role === "Department Head";
  const managedDeptIds = isDeptHead ? getDepartmentHeadManagedDeptIds(currentUser, departments, employees) : [];

  const [searchTerm, setSearchTerm] = useState("");

  // Modal Dialogs
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedDept, setSelectedDept] = useState<Department | null>(null);

  // Form Fields
  const [deptId, setDeptId] = useState("");
  const [deptName, setDeptName] = useState("");
  const [deptCode, setDeptCode] = useState("");
  const [description, setDescription] = useState("");
  const [deptStatus, setDeptStatus] = useState<"Active" | "Inactive">("Active");
  const [headEmployeeId, setHeadEmployeeId] = useState("");
  const [parentDepartmentId, setParentDepartmentId] = useState("");

  const { showSuccess, showError, showWarning } = useToast();

  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDeleteDept, setConfirmDeleteDept] = useState<Department | null>(null);

  const filteredDepts = departments.filter(d => {
    if (isDeptHead && managedDeptIds.length > 0 && !managedDeptIds.includes(d.id)) return false;
    return (
      d.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      d.code.toLowerCase().includes(searchTerm.toLowerCase())
    );
  });

  const resetForm = () => {
    setDeptId("");
    setDeptName("");
    setDeptCode("");
    setDescription("");
    setDeptStatus("Active");
    setHeadEmployeeId("");
    setParentDepartmentId("");
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});
  };

  const handleOpenAdd = () => {
    resetForm();
    setAddModalOpen(true);
  };

  const handleOpenEdit = (d: Department) => {
    setSelectedDept(d);
    setDeptId(d.id);
    setDeptName(d.name);
    setDeptCode(d.code);
    setDescription(d.description);
    setDeptStatus(d.status);
    setHeadEmployeeId(d.headEmployeeId || "");
    setParentDepartmentId(d.parentDepartmentId || "");
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});
    setEditModalOpen(true);
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});

    const check = validateDepartmentForm(
      { name: deptName, code: deptCode, status: deptStatus, parentDepartmentId },
      departments,
      employees,
      "add"
    );
    if (!check.valid) {
      setFieldErrors(check.errors);
      setFormError(check.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(check.errors);
      return;
    }

    setIsSubmitting(true);
    const uniqueId = deptCode.trim().toUpperCase();

    const newDept: Department = {
      id: uniqueId,
      name: deptName.trim(),
      code: uniqueId,
      description: description.trim(),
      status: deptStatus,
      headEmployeeId: headEmployeeId || undefined,
      parentDepartmentId: parentDepartmentId || undefined,
      createdDate: new Date().toISOString().replace("T", " ").substring(0, 19),
      updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19)
    };

    const ok = onAddDepartment(newDept);
    if (ok) {
      setFormSuccess("Department created successfully!");
      showSuccess(`Department "${newDept.name}" (${newDept.code}) created.`);
      onLogAction(
        "Departments",
        "Department Created",
        newDept.code,
        `Created department: ${newDept.name} (${newDept.code})`
      );
      setTimeout(() => {
        setIsSubmitting(false);
        setAddModalOpen(false);
        resetForm();
      }, 700);
    } else {
      setIsSubmitting(false);
      setFormError("Failed to create department. Ensure the department name and code are unique.");
      showError("Could not create department. Please verify name and code uniqueness.");
    }
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !selectedDept) return;
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});

    const check = validateDepartmentForm(
      {
        id: selectedDept.id,
        name: deptName,
        code: deptCode,
        status: deptStatus,
        parentDepartmentId,
      },
      departments,
      employees,
      "edit"
    );
    if (!check.valid) {
      setFieldErrors(check.errors);
      setFormError(check.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(check.errors);
      return;
    }

    setIsSubmitting(true);
    const updatedDept: Department = {
      ...selectedDept,
      name: deptName.trim(),
      code: deptCode.trim().toUpperCase(),
      description: description.trim(),
      status: deptStatus,
      headEmployeeId: headEmployeeId || undefined,
      parentDepartmentId: parentDepartmentId || undefined,
      updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19)
    };

    onUpdateDepartment(updatedDept);
    setFormSuccess("Department updated successfully!");
    showSuccess(`Department "${updatedDept.name}" updated.`);
    onLogAction(
      "Departments",
      "Department Updated",
      updatedDept.code,
      `Updated department options for ${updatedDept.name}`
    );
    setTimeout(() => {
      setIsSubmitting(false);
      setEditModalOpen(false);
    }, 700);
  };

  const handleDelete = (dept: Department) => {
    const assignedCount = employees.filter(emp => emp.departmentId === dept.id).length;

    if (assignedCount > 0) {
      showError(
        `Cannot delete "${dept.name}" because ${assignedCount} employee(s) are still assigned to it. Reassign those employees first.`,
        "Department Deletion Blocked"
      );
      return;
    }

    setConfirmDeleteDept(dept);
  };

  const executeDeleteDepartment = () => {
    if (!confirmDeleteDept) return;
    const dept = confirmDeleteDept;
    setConfirmDeleteDept(null);
    const ok = onDeleteDepartment(dept.id);
    if (ok) {
      showSuccess(`Department "${dept.name}" permanently deleted.`);
      onLogAction(
        "Departments",
        "Department Deleted",
        dept.code,
        `Permanently deleted department: ${dept.name}`
      );
    } else {
      showError(`Unable to delete department "${dept.name}". Check permissions or active employee links.`);
    }
  };

  const buildDepartmentReportPayload = (): ReportExportPayload => {
    const totalPersonnel = filteredDepts.reduce(
      (sum, d) => sum + employees.filter(e => e.departmentId === d.id).length,
      0
    );
    const activePersonnel = filteredDepts.reduce(
      (sum, d) => sum + employees.filter(e => e.departmentId === d.id && e.status === "Active").length,
      0
    );
    return {
      reportTitle: "Organizational Departments Summary Report",
      filePrefix: "Department_Report",
      reportSubtitle: searchTerm ? `Search Filter: "${searchTerm}"` : "All Authorized Organizational Units",
      departmentOrUnit: isDeptHead && managedDeptIds.length > 0 ? filteredDepts.map(d => d.name).join(", ") : "All Departments",
      generatedAt: formatReportDateTime(),
      generatedBy: currentUser?.fullName || currentUser?.email,
      orientation: "landscape",
      summaryMetrics: [
        { label: "Total Departments", value: `${filteredDepts.length}` },
        { label: "Active Departments", value: `${filteredDepts.filter(d => d.status === "Active").length}` },
        { label: "Total Personnel", value: `${totalPersonnel}` }
      ],
      columns: [
        { header: "Code" },
        { header: "Department Name" },
        { header: "Department Head" },
        { header: "Parent Department" },
        { header: "Active Staff", align: "center" },
        { header: "Total Staff", align: "center" },
        { header: "Status", align: "center" }
      ],
      rows: filteredDepts.map(d => {
        const deptEmps = employees.filter(e => e.departmentId === d.id);
        const headEmp = d.headEmployeeId ? employees.find(e => e.employeeId === d.headEmployeeId) : null;
        const parentDept = d.parentDepartmentId ? departments.find(p => p.id === d.parentDepartmentId) : null;
        return [
          d.code,
          d.name,
          headEmp ? headEmp.fullName : (d.headEmployeeId || "-"),
          parentDept ? parentDept.name : "Root Unit",
          deptEmps.filter(e => e.status === "Active").length,
          deptEmps.length,
          d.status
        ];
      }),
      totalsRow: [
        "TOTAL",
        `${filteredDepts.length} Departments`,
        "",
        "",
        activePersonnel,
        totalPersonnel,
        ""
      ],
      emptyMessage: "No organizational departments match current filter."
    };
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-800 tracking-tight">Department Management</h2>
          <p className="text-xs text-slate-500 mt-1">Configure physical &amp; operational organizational units.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {canPrint && (
            <ReportPrintButton
              printData={buildDepartmentReportPayload}
              companyConfig={companyConfig}
              id="btn-print-departments"
            />
          )}
          {canExport && (
            <ReportPDFExportButton
              reportData={buildDepartmentReportPayload}
              companyConfig={companyConfig}
              id="btn-pdf-departments"
            />
          )}
          {canCreate && (
            <button
              onClick={handleOpenAdd}
              className="flex items-center justify-center gap-1.5 px-4 py-2 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg shadow-sm transition-all"
              id="btn-add-department-trigger"
            >
              <Plus className="h-4 w-4" />
              <span>Add Department</span>
            </button>
          )}
        </div>
      </div>

      {/* Search Input */}
      <div className="bg-white border rounded-lg p-4 shadow-2xs">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search by Department Name or Code..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border rounded-lg text-xs ring-primary-custom"
          />
        </div>
      </div>

      {/* Grid of Departments */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredDepts.length === 0 ? (
          <div className="col-span-full text-center py-12 bg-white rounded-lg border text-slate-400 text-xs font-semibold">
            No departments found. Create one above.
          </div>
        ) : (
          filteredDepts.map(dept => {
            const assignedCount = employees.filter(emp => emp.departmentId === dept.id).length;
            return (
              <div key={dept.id} className="bg-white border rounded-lg p-5 flex flex-col justify-between shadow-2xs hover:border-slate-300 transition-all">
                <div>
                  <div className="flex justify-between items-start">
                    <span className="inline-block text-[10px] font-bold bg-primary-custom text-white px-2 py-0.5 rounded-sm uppercase tracking-wider">
                      {dept.code}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                      dept.status === "Active" 
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-100" 
                        : "bg-rose-50 text-rose-700 border border-rose-100"
                    }`}>
                      {dept.status}
                    </span>
                  </div>

                  <h3 className="font-extrabold text-slate-800 mt-2 text-sm md:text-base leading-tight truncate">{dept.name}</h3>
                  
                  {/* Department Head & Parent Badges */}
                  <div className="flex flex-wrap gap-1.5 mt-2 text-[10px]">
                    {dept.headEmployeeId && (() => {
                      const headEmp = employees.find(e => e.employeeId === dept.headEmployeeId);
                      return (
                        <span className="bg-sky-50 text-sky-800 border border-sky-200 px-2 py-0.5 rounded font-semibold flex items-center gap-1" title="Department Head">
                          <span>Head:</span>
                          <span className="font-bold">{headEmp ? headEmp.fullName : dept.headEmployeeId}</span>
                        </span>
                      );
                    })()}
                    {dept.parentDepartmentId && (() => {
                      const parentDept = departments.find(d => d.id === dept.parentDepartmentId);
                      return (
                        <span className="bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded font-semibold flex items-center gap-1" title="Parent Department">
                          <span>Parent:</span>
                          <span className="font-bold">{parentDept ? parentDept.name : dept.parentDepartmentId}</span>
                        </span>
                      );
                    })()}
                  </div>

                  <p className="text-[11px] text-slate-500 mt-2 line-clamp-2 min-h-[2.2rem] font-medium leading-relaxed">
                    {dept.description || "No description provided."}
                  </p>
                </div>

                <div className="border-t border-slate-100 mt-4 pt-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-slate-400 block text-[9px] uppercase font-bold tracking-wider">Enrolled Personnel</span>
                    <span className="font-extrabold text-slate-800 text-sm">{assignedCount} employees</span>
                  </div>
                  {(canEdit || canDelete) && (
                    <div className="flex items-center gap-1">
                      {canEdit && (
                        <button
                          onClick={() => handleOpenEdit(dept)}
                          className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-slate-50 rounded-lg transition-colors"
                          title="Edit details"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          onClick={() => handleDelete(dept)}
                          className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                          title="Delete Department"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ADD DEPARTMENT MODAL */}
      {addModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">Register Organizational Unit</h3>
              <button onClick={() => setAddModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} noValidate className="p-5 space-y-4">
              {(formError || Object.keys(fieldErrors).length > 0) && (
                <ValidationSummary errors={fieldErrors} message={formError} />
              )}
              {formSuccess && (
                <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold">
                  {formSuccess}
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Department Name <span className="text-rose-500">*</span></label>
                <input
                  data-field="name"
                  type="text"
                  placeholder="e.g. Human Resource &amp; Admin"
                  value={deptName}
                  onChange={(e) => {
                    setDeptName(e.target.value);
                    if (fieldErrors.name) setFieldErrors(p => ({ ...p, name: "" }));
                  }}
                  className={fieldInputClass(Boolean(fieldErrors.name), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                />
                <FormFieldError error={fieldErrors.name} />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Department Code <span className="text-rose-500">*</span></label>
                  <input
                    data-field="code"
                    type="text"
                    placeholder="e.g. HRAD"
                    value={deptCode}
                    onChange={(e) => {
                      setDeptCode(e.target.value);
                      if (fieldErrors.code) setFieldErrors(p => ({ ...p, code: "" }));
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.code), "w-full px-3 py-2 border rounded-lg text-xs font-bold ring-primary-custom uppercase")}
                  />
                  <FormFieldError error={fieldErrors.code} />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Initial Status</label>
                  <select
                    data-field="status"
                    value={deptStatus}
                    onChange={(e) => {
                      setDeptStatus(e.target.value as any);
                      if (fieldErrors.status) setFieldErrors(p => ({ ...p, status: "" }));
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.status), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom")}
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                  <FormFieldError error={fieldErrors.status} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Department Head (Master)</label>
                  <select
                    value={headEmployeeId}
                    onChange={(e) => setHeadEmployeeId(e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom"
                  >
                    <option value="">-- No Head Assigned --</option>
                    {employees.filter(e => e.status === "Active").map(emp => (
                      <option key={emp.employeeId} value={emp.employeeId}>
                        {emp.fullName} ({emp.employeeId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Parent Department</label>
                  <select
                    data-field="parentDepartmentId"
                    value={parentDepartmentId}
                    onChange={(e) => {
                      setParentDepartmentId(e.target.value);
                      if (fieldErrors.parentDepartmentId) setFieldErrors(p => ({ ...p, parentDepartmentId: "" }));
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.parentDepartmentId), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom")}
                  >
                    <option value="">-- Top Level (Root) --</option>
                    {departments.filter(d => d.status === "Active").map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                  <FormFieldError error={fieldErrors.parentDepartmentId} />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Description</label>
                <textarea
                  rows={3}
                  placeholder="Briefly describe operational responsibilities..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1 disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  {isSubmitting ? "Saving..." : "Save Department"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT DEPARTMENT MODAL */}
      {editModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-5 py-3.5 border-b flex justify-between items-center">
              <h3 className="font-extrabold text-xs uppercase tracking-wider">Modify Department: {selectedDept?.code}</h3>
              <button onClick={() => setEditModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} noValidate className="p-5 space-y-4">
              {(formError || Object.keys(fieldErrors).length > 0) && (
                <ValidationSummary errors={fieldErrors} message={formError} />
              )}
              {formSuccess && (
                <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold">
                  {formSuccess}
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Department Name <span className="text-rose-500">*</span></label>
                <input
                  data-field="name"
                  type="text"
                  value={deptName}
                  onChange={(e) => {
                    setDeptName(e.target.value);
                    if (fieldErrors.name) setFieldErrors(p => ({ ...p, name: "" }));
                  }}
                  className={fieldInputClass(Boolean(fieldErrors.name), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                />
                <FormFieldError error={fieldErrors.name} />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Department Code <span className="text-rose-500">*</span></label>
                  <input
                    data-field="code"
                    type="text"
                    value={deptCode}
                    onChange={(e) => {
                      setDeptCode(e.target.value);
                      if (fieldErrors.code) setFieldErrors(p => ({ ...p, code: "" }));
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.code), "w-full px-3 py-2 border rounded-lg text-xs font-bold ring-primary-custom uppercase")}
                  />
                  <FormFieldError error={fieldErrors.code} />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Status</label>
                  <select
                    data-field="status"
                    value={deptStatus}
                    onChange={(e) => {
                      setDeptStatus(e.target.value as any);
                      if (fieldErrors.status) setFieldErrors(p => ({ ...p, status: "" }));
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.status), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom")}
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                  <FormFieldError error={fieldErrors.status} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Department Head (Master)</label>
                  <select
                    value={headEmployeeId}
                    onChange={(e) => setHeadEmployeeId(e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom"
                  >
                    <option value="">-- No Head Assigned --</option>
                    {employees.filter(e => e.status === "Active").map(emp => (
                      <option key={emp.employeeId} value={emp.employeeId}>
                        {emp.fullName} ({emp.employeeId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Parent Department</label>
                  <select
                    data-field="parentDepartmentId"
                    value={parentDepartmentId}
                    onChange={(e) => {
                      setParentDepartmentId(e.target.value);
                      if (fieldErrors.parentDepartmentId) setFieldErrors(p => ({ ...p, parentDepartmentId: "" }));
                    }}
                    className={fieldInputClass(Boolean(fieldErrors.parentDepartmentId), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom")}
                  >
                    <option value="">-- Top Level (Root) --</option>
                    {departments.filter(d => d.status === "Active" && d.id !== selectedDept?.id).map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                  <FormFieldError error={fieldErrors.parentDepartmentId} />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-700">Description</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 text-xs font-extrabold text-white bg-primary-custom hover:opacity-95 rounded-lg flex items-center gap-1 disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  {isSubmitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteDept)}
        title="Delete Department"
        message={
          confirmDeleteDept ? (
            <>
              Are you sure you want to permanently delete department <strong>{confirmDeleteDept.name}</strong> ({confirmDeleteDept.code})? This action cannot be undone.
            </>
          ) : null
        }
        confirmText="Delete Department"
        variant="danger"
        onConfirm={executeDeleteDepartment}
        onCancel={() => setConfirmDeleteDept(null)}
      />
    </div>
  );
}
