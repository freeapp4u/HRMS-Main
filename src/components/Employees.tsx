import React, { useState, useEffect, useMemo } from "react";
import { Employee, Department, User, FamilyMember, ModulePermission, CompanyConfig, RolePermissions, DriveAssociation, EducationRecord, EmergencyContact, EmploymentHistoryItem } from "../types";
import { uploadFileToStorage } from "../firebase";
import { getDepartmentHeadManagedDeptIds, isAccountantLimitedEmployeeView, resolveOwnEmployeeRecord, UNAUTHORIZED_EMPLOYEE_RECORD_MSG } from "../utils/rbacUtils";
import { normalizeEmail } from "../utils/employeeLinkingService";
import { formatReportDateTime, ReportExportPayload } from "../utils/reportBranding";
import ReportPrintButton from "./reports/ReportPrintButton";
import ReportPDFExportButton from "./reports/ReportPDFExportButton";
import { 
  Plus, Search, SlidersHorizontal, Eye, Edit, UserX, UserCheck, 
  X, Save, FileSpreadsheet, Download, EyeOff, FileText, ExternalLink, Heart,
  Upload, CheckCircle2, AlertCircle, FileUp, RefreshCw, Trash2
} from "lucide-react";
import { useToast, ConfirmDialog } from "./ui/ToastProvider";
import { FormFieldError, ValidationSummary, fieldInputClass } from "./ui/FormFeedback";
import {
  validateEmployeeForm,
  focusFirstInvalidField,
  isValidOfficialEmployeeId,
  sanitizeEmployeeDocId,
  findEmployeeIdCollision,
  isValidEmail,
  isAuthorizedCompanyEmail,
} from "../utils/validation";

interface ParsedImportRow {
  rowIndex: number;
  raw: Record<string, string>;
  employeeObj?: Employee;
  isValid: boolean;
  errors: string[];
}

function parseCSVText(text: string): string[][] {
  const lines: string[][] = [];
  const rawLines = text.split(/\r\n|\n|\r/);
  for (let rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const row: string[] = [];
    let insideQuote = false;
    let entry = "";
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        insideQuote = !insideQuote;
      } else if (char === ',' && !insideQuote) {
        row.push(entry.trim().replace(/^"|"$/g, ''));
        entry = "";
      } else {
        entry += char;
      }
    }
    row.push(entry.trim().replace(/^"|"$/g, ''));
    lines.push(row);
  }
  return lines;
}

interface EmployeesProps {
  employees: Employee[];
  departments: Department[];
  familyMembers?: FamilyMember[];
  companyConfig?: CompanyConfig;
  currentUser: User | null;
  initialSubTab?: string;
  onSubTabChange?: (subTab: string) => void;
  permissions?: ModulePermission;
  rolePermissions?: RolePermissions;
  driveAssociations?: DriveAssociation[];
  onAddEmployee: (emp: Employee) => Promise<boolean> | boolean;
  onAddEmployeesBulk?: (emps: Employee[]) => Promise<{ successCount: number; failCount: number; failedErrors: string[] }>;
  onUpdateEmployee: (emp: Employee) => void;
  onReassignEmployeeId?: (oldEmpId: string, newEmpId: string, reason: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteEmployee?: (id: string) => boolean;
  onAddFamilyMember?: (fm: FamilyMember) => Promise<boolean> | boolean;
  onLogAction: (module: string, action: string, record: string, details: string) => void;
}

export default function Employees({
  employees,
  departments,
  familyMembers = [],
  companyConfig,
  currentUser,
  initialSubTab,
  onSubTabChange,
  permissions,
  rolePermissions,
  driveAssociations,
  onAddEmployee,
  onAddEmployeesBulk,
  onUpdateEmployee,
  onReassignEmployeeId,
  onDeleteEmployee,
  onAddFamilyMember,
  onLogAction
}: EmployeesProps) {
  const canCreate = permissions ? permissions.actions.create : currentUser?.role !== "Auditor";
  const canEdit = permissions ? permissions.actions.edit : currentUser?.role !== "Auditor";
  const canDelete = permissions ? permissions.actions.delete : (currentUser?.role === "Administrator" || currentUser?.role === "HR Officer");
  const canExport = permissions ? permissions.actions.export : true;
  const canPrint = permissions ? permissions.actions.print : canExport;
  const limitedView = isAccountantLimitedEmployeeView(currentUser, permissions);
  const canSeeMedicalDependents = !limitedView || Boolean(rolePermissions?.modulePermissions?.medical?.actions?.view);
  const canSeeLinkedDocuments = !limitedView || Boolean(rolePermissions?.modulePermissions?.documents?.actions?.view);
  const canUseEnrollmentSub = permissions ? permissions.submenus.enrollment !== false : canCreate;
  const canUseBulkImportSub = permissions ? permissions.submenus.bulk_import !== false : canCreate;
  const isEmployeeRole = currentUser?.role === "Employee";
  const isDeptHead = currentUser?.role === "Department Head";
  const effectiveScope = isEmployeeRole ? "own" : (permissions?.dataScope || (isDeptHead ? "team" : "all"));
  const managedDeptIds = (isDeptHead || effectiveScope === "team") ? getDepartmentHeadManagedDeptIds(currentUser, departments, employees) : [];
  const ownEmp = resolveOwnEmployeeRecord(currentUser, employees);
  const myEmpId = ownEmp?.employeeId || currentUser?.employeeId;

  const isEmpInScope = (emp: Employee): boolean => {
    if (effectiveScope === "own") {
      return Boolean(myEmpId && emp.employeeId === myEmpId);
    }
    if (effectiveScope === "team" && managedDeptIds.length > 0) {
      return managedDeptIds.includes(emp.departmentId);
    }
    return true;
  };

  // Search & Filter States
  const [searchTerm, setSearchTerm] = useState("");
  const [filterDepartment, setFilterDepartment] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterStatus, setFilterStatus] = useState("Active"); // Default to Active

  // CSV Import States
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importSummaryOpen, setImportSummaryOpen] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState("");
  const [importRows, setImportRows] = useState<ParsedImportRow[]>([]);
  const [isProcessingImport, setIsProcessingImport] = useState(false);
  const [importSuccessCount, setImportSuccessCount] = useState(0);
  const [importFailCount, setImportFailCount] = useState(0);
  const [importDuplicateCount, setImportDuplicateCount] = useState(0);
  const [importErrors, setImportErrors] = useState<string[]>([]);

  // Dialog States
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);

  // Drive File Associations State (Firestore-backed via driveAssociations prop)
  const [driveAssocs, setDriveAssocs] = useState<DriveAssociation[]>([]);
  React.useEffect(() => {
    if (detailModalOpen && selectedEmployee && driveAssociations) {
      setDriveAssocs(
        driveAssociations.filter(
          (a) => a.targetType === "Employee" && a.targetId === selectedEmployee.employeeId
        )
      );
    } else {
      setDriveAssocs([]);
    }
  }, [detailModalOpen, selectedEmployee, driveAssociations]);

  // Form States
  const [employeeId, setEmployeeId] = useState("");
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [gender, setGender] = useState<"Male" | "Female">("Male");
  const [dob, setDob] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [altPhoneNumber, setAltPhoneNumber] = useState("");
  const [address, setAddress] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [position, setPosition] = useState("");
  const [employmentType, setEmploymentType] = useState<"Permanent" | "Contract" | "Temporary" | "Intern">("Permanent");
  const [hireDate, setHireDate] = useState("");
  const [empStatus, setEmpStatus] = useState<"Active" | "Inactive">("Active");
  const [category, setCategory] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [reportingManager, setReportingManager] = useState("");
  const [educationList, setEducationList] = useState<EducationRecord[]>([]);
  const [emergencyList, setEmergencyList] = useState<EmergencyContact[]>([]);
  const [historyList, setHistoryList] = useState<EmploymentHistoryItem[]>([]);

  const { showSuccess, showError, showWarning } = useToast();
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmDeleteEmp, setConfirmDeleteEmp] = useState<Employee | null>(null);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [reassignNewId, setReassignNewId] = useState("");
  const [reassignReason, setReassignReason] = useState("");
  const [reassignError, setReassignError] = useState("");
  const [isReassigning, setIsReassigning] = useState(false);

  // Get only active departments for enrollment dropdown
  const activeDepartments = departments.filter(d => d.status === "Active");

  // Filtered List
  const filteredEmployees = employees.filter(emp => {
    if (!isEmpInScope(emp)) {
      return false;
    }
    const matchSearch = 
      emp.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      emp.employeeId.toLowerCase().includes(searchTerm.toLowerCase()) ||
      emp.position.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchDept = filterDepartment ? emp.departmentId === filterDepartment : true;
    const matchType = filterType ? emp.employmentType === filterType : true;
    const matchStatus = filterStatus ? emp.status === filterStatus : true;

    return matchSearch && matchDept && matchType && matchStatus;
  });

  const resetForm = () => {
    setEmployeeId("");
    setFirstName("");
    setMiddleName("");
    setLastName("");
    setGender("Male");
    setDob("");
    setEmail("");
    setPhoneNumber("");
    setAltPhoneNumber("");
    setAddress("");
    setDepartmentId(activeDepartments[0]?.id || "");
    setPosition("");
    setEmploymentType("Permanent");
    setHireDate(new Date().toISOString().split("T")[0]);
    setEmpStatus("Active");
    setCategory("");
    setPhotoUrl("");
    setReportingManager("");
    setEducationList([]);
    setEmergencyList([]);
    setHistoryList([]);
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});
  };

  const handleOpenAdd = () => {
    resetForm();
    // Official Employee ID must be manually entered by HR (never auto-generated)
    setEmployeeId("");
    setAddModalOpen(true);
  };

  const closeAddModal = () => {
    setAddModalOpen(false);
    if (initialSubTab === "enrollment" && onSubTabChange) {
      onSubTabChange("directory");
    }
  };

  const closeImportModal = () => {
    setImportModalOpen(false);
    if (initialSubTab === "bulk_import" && onSubTabChange) {
      onSubTabChange("directory");
    }
  };

  useEffect(() => {
    if (initialSubTab === "enrollment" && canCreate && canUseEnrollmentSub) {
      handleOpenAdd();
    } else if (initialSubTab === "bulk_import" && canCreate && canUseBulkImportSub) {
      setImportRows([]);
      setSelectedFileName("");
      setImportModalOpen(true);
    } else if (initialSubTab === "directory") {
      setAddModalOpen(false);
      setImportModalOpen(false);
    }
  }, [initialSubTab]);

  const handleOpenEdit = (emp: Employee) => {
    if (!isEmpInScope(emp)) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return;
    }
    setSelectedEmployee(emp);
    setEmployeeId(emp.employeeId);
    setFirstName(emp.firstName);
    setMiddleName(emp.middleName);
    setLastName(emp.lastName);
    setGender(emp.gender);
    setDob(emp.dob);
    setEmail(emp.email);
    setPhoneNumber(emp.phoneNumber);
    setAltPhoneNumber(emp.altPhoneNumber || "");
    setAddress(emp.address);
    setDepartmentId(emp.departmentId);
    setPosition(emp.position);
    setEmploymentType(emp.employmentType);
    setHireDate(emp.hireDate);
    setEmpStatus(emp.status);
    setCategory(emp.category || "");
    setPhotoUrl(emp.photoUrl || "");
    setReportingManager(emp.reportingManager || "");
    setEducationList(emp.education ? [...emp.education] : []);
    setEmergencyList(emp.emergencyContacts ? [...emp.emergencyContacts] : []);
    setHistoryList(emp.employmentHistory ? [...emp.employmentHistory] : []);
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});
    setEditModalOpen(true);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showError("Please select an image file (PNG, JPG, WebP) for the employee photograph.");
      return;
    }
    setPhotoUploading(true);
    try {
      const rawTargetId = (employeeId || selectedEmployee?.employeeId || `EMP_${Date.now()}`).trim();
      const safeFolderId = sanitizeEmployeeDocId(rawTargetId) || `EMP_${Date.now()}`;
      const uploaded = await uploadFileToStorage(`employee_photos/${safeFolderId}`, file);
      setPhotoUrl(uploaded.url);
      showSuccess("Employee photograph uploaded successfully.");
    } catch (err: any) {
      showError(err?.message || "Failed to upload employee photograph.");
    } finally {
      setPhotoUploading(false);
      e.target.value = "";
    }
  };

  const handleOpenView = (emp: Employee) => {
    if (!isEmpInScope(emp)) {
      showError(UNAUTHORIZED_EMPLOYEE_RECORD_MSG);
      return;
    }
    if (currentUser?.role === "Accountant") {
      onLogAction(
        "Employee",
        "View Employee Profile",
        emp.employeeId,
        `Accountant viewed employee profile for ${emp.fullName} (${emp.employeeId})${limitedView ? " [Limited Work Profile]" : ""}`
      );
    }
    setSelectedEmployee(emp);
    setDetailModalOpen(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});

    const check = validateEmployeeForm(
      {
        employeeId,
        firstName,
        middleName,
        lastName,
        gender,
        dob,
        email,
        phoneNumber,
        altPhoneNumber,
        address,
        departmentId,
        position,
        employmentType,
        hireDate,
        status: empStatus,
      },
      employees,
      departments,
      "add"
    );

    if (!check.valid) {
      setFieldErrors(check.errors);
      setFormError(check.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(check.errors);
      return;
    }

    setIsSubmitting(true);

    const newEmp: Employee = {
      employeeId: employeeId.trim(),
      firstName: firstName.trim(),
      middleName: middleName.trim(),
      lastName: lastName.trim(),
      fullName: `${firstName.trim()} ${middleName.trim() ? middleName.trim() + " " : ""}${lastName.trim()}`,
      gender,
      dob,
      email: normalizeEmail(email),
      emailLower: normalizeEmail(email),
      phoneNumber: phoneNumber.trim(),
      altPhoneNumber: altPhoneNumber.trim(),
      address: address.trim(),
      departmentId,
      position: position.trim(),
      employmentType,
      hireDate,
      status: empStatus,
      category: category.trim(),
      photoUrl: photoUrl.trim() || undefined,
      reportingManager: reportingManager.trim() || undefined,
      education: educationList.filter(ed => ed.qualification.trim() || ed.institution.trim()),
      emergencyContacts: emergencyList.filter(ec => ec.fullName.trim() || ec.phoneNumber.trim()),
      employmentHistory: historyList.filter(eh => eh.title.trim() || eh.departmentOrOrganization.trim()),
      uid: null,
      createdDate: new Date().toISOString().replace("T", " ").substring(0, 19),
      createdBy: currentUser?.email || "system@ethiopianre.com",
      updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19),
      updatedBy: currentUser?.email || "system@ethiopianre.com"
    };

    const success = await Promise.resolve(onAddEmployee(newEmp));
    if (success) {
      setFormSuccess("Employee registered successfully!");
      showSuccess(`Employee ${newEmp.fullName} (${newEmp.employeeId}) enrolled.`);
      onLogAction(
        "Employee",
        "Employee Created",
        newEmp.employeeId,
        `Enrolled employee ${newEmp.fullName} in ${newEmp.departmentId}`
      );
      setTimeout(() => {
        setIsSubmitting(false);
        setAddModalOpen(false);
        resetForm();
      }, 700);
    } else {
      setIsSubmitting(false);
      setFieldErrors(p => ({
        ...p,
        employeeId: "This Employee ID or email already exists or could not be saved. Verify uniqueness.",
      }));
      setFormError("Duplicate Employee ID, email, or database constraint failed. Verify uniqueness before saving.");
      showError("Could not enroll employee. Duplicate ID or database constraint failed.");
    }
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !selectedEmployee) return;
    setFormError("");
    setFormSuccess("");
    setFieldErrors({});

    const check = validateEmployeeForm(
      {
        employeeId: selectedEmployee.employeeId,
        firstName,
        middleName,
        lastName,
        gender,
        dob,
        email,
        phoneNumber,
        altPhoneNumber,
        address,
        departmentId,
        position,
        employmentType,
        hireDate,
        status: empStatus,
      },
      employees,
      departments,
      "edit"
    );

    if (!check.valid) {
      setFieldErrors(check.errors);
      setFormError(check.summaryMessage || "Please correct the highlighted fields.");
      focusFirstInvalidField(check.errors);
      return;
    }

    setIsSubmitting(true);

    const updatedEmp: Employee = {
      ...selectedEmployee,
      firstName: firstName.trim(),
      middleName: middleName.trim(),
      lastName: lastName.trim(),
      fullName: `${firstName.trim()} ${middleName.trim() ? middleName.trim() + " " : ""}${lastName.trim()}`,
      gender,
      dob,
      email: normalizeEmail(email),
      emailLower: normalizeEmail(email),
      phoneNumber: phoneNumber.trim(),
      altPhoneNumber: altPhoneNumber.trim(),
      address: address.trim(),
      departmentId,
      position: position.trim(),
      employmentType,
      hireDate,
      status: empStatus,
      category: category.trim(),
      photoUrl: photoUrl.trim() || undefined,
      reportingManager: reportingManager.trim() || undefined,
      education: educationList.filter(ed => ed.qualification.trim() || ed.institution.trim()),
      emergencyContacts: emergencyList.filter(ec => ec.fullName.trim() || ec.phoneNumber.trim()),
      employmentHistory: historyList.filter(eh => eh.title.trim() || eh.departmentOrOrganization.trim()),
      updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19),
      updatedBy: currentUser?.email || "system@ethiopianre.com"
    };

    onUpdateEmployee(updatedEmp);
    setFormSuccess("Employee folder updated successfully!");
    showSuccess(`Updated employee profile for ${updatedEmp.fullName}.`);
    onLogAction(
      "Employee",
      "Employee Updated",
      updatedEmp.employeeId,
      `Updated employee parameters for ${updatedEmp.fullName}`
    );
    setTimeout(() => {
      setIsSubmitting(false);
      setEditModalOpen(false);
    }, 700);
  };

  const handleToggleStatus = (emp: Employee) => {
    const nextStatus: "Active" | "Inactive" = emp.status === "Active" ? "Inactive" : "Active";
    const updated = {
      ...emp,
      status: nextStatus,
      updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19),
      updatedBy: currentUser?.email || "system@ethiopianre.com"
    };
    onUpdateEmployee(updated);
    showSuccess(`${emp.fullName} marked as ${nextStatus}.`);
    onLogAction(
      "Employee",
      nextStatus === "Active" ? "Employee Activated" : "Employee Deactivated",
      emp.employeeId,
      `Toggled status of ${emp.fullName} to ${nextStatus}`
    );
  };

  const handleDeleteClick = (emp: Employee) => {
    if (!canDelete) {
      showError("Role Restriction: You do not have permission to delete employee records.");
      return;
    }
    setConfirmDeleteEmp(emp);
  };

  const executeDeleteEmployee = () => {
    if (!confirmDeleteEmp || !onDeleteEmployee) return;
    const emp = confirmDeleteEmp;
    setConfirmDeleteEmp(null);
    const ok = onDeleteEmployee(emp.employeeId);
    if (ok) {
      showSuccess(`Employee ${emp.fullName} (${emp.employeeId}) archived successfully.`);
    } else {
      showError("Could not delete employee record. Verify your permissions.");
    }
  };

  // Download CSV Import Template
  const handleDownloadTemplate = () => {
    const headers = [
      "EmployeeID", "FirstName", "MiddleName", "LastName", "Gender",
      "DateOfBirth", "EmploymentDate", "Email", "PhoneNumber",
      "DepartmentCode", "JobTitle", "EmploymentType", "EmploymentStatus", "BasicSalary"
    ].join(",");
    
    const sampleComment = "# ETHIO-RE HRMS EMPLOYEE BULK IMPORT TEMPLATE\r\n# WARNING: Please delete this sample row (EMP999) before uploading actual employee records!";
    const sampleRow = [
      "EMP999", "Abebe", "Kebede", "Tessema", "Male",
      "1992-04-15", "2026-01-01", "abebe.kebede@ethiopianre.com", "+251-911-000000",
      "HRAD", "Senior Underwriter", "Permanent", "Active", "25000"
    ].join(",");

    const csvContent = `${sampleComment}\r\n${headers}\r\n${sampleRow}\r\n`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "ethiore_employee_import_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Upload and Parse CSV File
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFileName(file.name);
    setIsProcessingImport(true);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      if (!text) {
        setIsProcessingImport(false);
        return;
      }

      const lines = parseCSVText(text);
      if (lines.length < 2) {
        showError("Uploaded CSV file is empty or missing valid header/data rows.", "Invalid CSV File");
        setIsProcessingImport(false);
        return;
      }

      const header = lines[0].map(h => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
      const dataLines = lines.slice(1);

      const parsed: ParsedImportRow[] = [];
      const seenEmpIdsInCsv = new Set<string>();
      const seenDocIdsInCsv = new Set<string>();
      const seenEmailsInCsv = new Set<string>();
      let dupCount = 0;

      dataLines.forEach((row, idx) => {
        if (row.length === 0 || (row.length === 1 && !row[0].trim())) return;

        const raw: Record<string, string> = {};
        header.forEach((hName, colIdx) => {
          raw[hName] = row[colIdx] ? row[colIdx].trim() : "";
        });

        // Extract key fields with fallback aliases — preserve exact HR Employee ID formatting
        const empId = (raw["employeeid"] || raw["id"] || raw["empid"] || "").trim();
        const fName = raw["firstname"] || raw["first"] || raw["name"] || "";
        const mName = raw["middlename"] || raw["middle"] || "";
        const lName = raw["lastname"] || raw["last"] || "";
        const gInput = (raw["gender"] || "Male").trim();
        const dobInput = raw["dateofbirth"] || raw["dob"] || raw["birthdate"] || "1990-01-01";
        const hireInput = raw["employmentdate"] || raw["hiredate"] || raw["employmentdate"] || new Date().toISOString().split("T")[0];
        const emailInput = raw["email"] || raw["workemail"] || "";
        const phoneInput = raw["phonenumber"] || raw["phone"] || raw["contact"] || "+251-900-000000";
        const deptCodeInput = (raw["departmentcode"] || raw["department"] || raw["deptcode"] || "").toUpperCase();
        const positionInput = raw["jobtitle"] || raw["position"] || raw["title"] || "Staff Officer";
        const empTypeInput = raw["employmenttype"] || raw["type"] || "Permanent";
        const empStatusInput = raw["employmentstatus"] || raw["status"] || "Active";
        const salaryInput = raw["basicsalary"] || raw["salary"] || "";

        const rowErrors: string[] = [];

        // 1. Mandatory Official Employee ID (no auto-generation, exact format preserved)
        if (!empId) {
          rowErrors.push("EmployeeID is mandatory and missing.");
        } else if (!isValidOfficialEmployeeId(empId)) {
          rowErrors.push(`Invalid EmployeeID '${empId}'. Use 1–64 chars (letters, numbers, '/', '-', '_', '.').`);
        } else {
          // Check for sample placeholder record
          if (empId.toUpperCase() === "EMP999") {
            rowErrors.push("Sample placeholder row (EMP999) must be removed before actual import.");
          }
          const empIdLower = empId.toLowerCase();
          const empDocKey = sanitizeEmployeeDocId(empId).toLowerCase();
          // Uniqueness check within CSV (case-insensitive)
          if (seenEmpIdsInCsv.has(empIdLower)) {
            rowErrors.push(`Duplicate EmployeeID '${empId}' within uploaded CSV file.`);
            dupCount++;
          } else if (seenDocIdsInCsv.has(empDocKey)) {
            rowErrors.push(`EmployeeID '${empId}' collides with another ID in this CSV storage key.`);
            dupCount++;
          } else {
            seenEmpIdsInCsv.add(empIdLower);
            seenDocIdsInCsv.add(empDocKey);
          }

          // Uniqueness check against existing system records (case-insensitive + storage key collision)
          const { duplicateId, docIdCollision } = findEmployeeIdCollision(empId, employees);
          if (duplicateId) {
            rowErrors.push(`EmployeeID '${empId}' is already registered in existing Employee Master.`);
            dupCount++;
          } else if (docIdCollision) {
            rowErrors.push(`EmployeeID '${empId}' collides with existing '${docIdCollision.employeeId}'.`);
            dupCount++;
          }
        }

        // 1b. Work Email Uniqueness & Format
        const normEmailVal = normalizeEmail(emailInput);
        if (!normEmailVal) {
          rowErrors.push("Official company Email is required.");
        } else if (!isValidEmail(normEmailVal) || !isAuthorizedCompanyEmail(normEmailVal)) {
          rowErrors.push(`Email '${emailInput}' must be a valid @ethiopianre.com (or authorized) email.`);
        } else {
          if (seenEmailsInCsv.has(normEmailVal)) {
            rowErrors.push(`Duplicate Email '${normEmailVal}' within uploaded CSV file.`);
          } else {
            seenEmailsInCsv.add(normEmailVal);
          }
          if (employees.some(e => normalizeEmail(e.email) === normEmailVal)) {
            rowErrors.push(`Email '${normEmailVal}' is already assigned to an existing employee.`);
          }
        }

        // 2. Mandatory Names
        if (!fName) rowErrors.push("FirstName is required.");
        if (!lName) rowErrors.push("LastName is required.");

        // 3. Department Code validation
        let matchedDeptId = "";
        if (!deptCodeInput) {
          rowErrors.push("DepartmentCode is required.");
        } else {
          const matchedDept = departments.find(d => 
            d.code.toUpperCase() === deptCodeInput || d.id.toUpperCase() === deptCodeInput
          );
          if (matchedDept) {
            matchedDeptId = matchedDept.id;
          } else {
            rowErrors.push(`DepartmentCode '${deptCodeInput}' does not exist in Department Admin.`);
          }
        }

        // 4. Gender Validation
        let genderVal: "Male" | "Female" = "Male";
        if (gInput.toLowerCase().startsWith("f")) {
          genderVal = "Female";
        } else if (gInput.toLowerCase().startsWith("m")) {
          genderVal = "Male";
        } else {
          rowErrors.push(`Invalid Gender '${gInput}'. Must be Male or Female.`);
        }

        // 5. Employment Type Validation
        let typeVal: "Permanent" | "Contract" | "Temporary" | "Intern" = "Permanent";
        const typeNorm = empTypeInput.toLowerCase();
        if (typeNorm.includes("perm")) typeVal = "Permanent";
        else if (typeNorm.includes("cont")) typeVal = "Contract";
        else if (typeNorm.includes("temp")) typeVal = "Temporary";
        else if (typeNorm.includes("intern")) typeVal = "Intern";
        else {
          rowErrors.push(`Invalid EmploymentType '${empTypeInput}'. Must be Permanent, Contract, Temporary, or Intern.`);
        }

        // 6. Status Validation
        let statusVal: "Active" | "Inactive" = "Active";
        if (empStatusInput.toLowerCase().startsWith("in")) {
          statusVal = "Inactive";
        }

        // 7. Salary Numeric Validation
        if (salaryInput && isNaN(Number(salaryInput))) {
          rowErrors.push(`BasicSalary '${salaryInput}' must be numeric.`);
        }

        const fullNameVal = `${fName} ${mName ? mName + " " : ""}${lName}`.trim();
        const isValid = rowErrors.length === 0;

        let employeeObj: Employee | undefined = undefined;
        if (isValid) {
          employeeObj = {
            employeeId: empId,
            firstName: fName,
            middleName: mName,
            lastName: lName,
            fullName: fullNameVal,
            gender: genderVal,
            dob: dobInput,
            email: normalizeEmail(emailInput),
            emailLower: normalizeEmail(emailInput),
            phoneNumber: phoneInput,
            address: "Addis Ababa, Ethiopia",
            departmentId: matchedDeptId,
            position: positionInput,
            employmentType: typeVal,
            hireDate: hireInput,
            status: statusVal,
            category: salaryInput ? `Salary: ETB ${Number(salaryInput).toLocaleString()}` : "",
            createdDate: new Date().toISOString().replace("T", " ").substring(0, 19),
            createdBy: currentUser?.email || "system@ethiopianre.com",
            updatedDate: new Date().toISOString().replace("T", " ").substring(0, 19),
            updatedBy: currentUser?.email || "system@ethiopianre.com"
          };
        }

        parsed.push({
          rowIndex: idx + 2,
          raw: {
            empId, fName, mName, lName, gender: genderVal, dobInput, hireInput,
            emailInput, phoneInput, deptCodeInput, positionInput, empTypeInput, empStatusInput, salaryInput
          },
          employeeObj,
          isValid,
          errors: rowErrors
        });
      });

      setImportRows(parsed);
      setImportDuplicateCount(dupCount);
      setIsProcessingImport(false);
    };
    reader.readAsText(file);
  };

  // Download Rejected / Error CSV Log
  const handleDownloadRejectedCSV = () => {
    const rejectedRows = importRows.filter(r => !r.isValid);
    if (rejectedRows.length === 0) {
      showWarning("No rejected records found in the current preview.");
      return;
    }

    let csvContent = "data:text/csv;charset=utf-8,RowNumber,EmployeeID,FirstName,LastName,DepartmentCode,ValidationErrors\r\n";
    rejectedRows.forEach(r => {
      const errs = r.errors.join("; ").replace(/"/g, '""');
      csvContent += `"${r.rowIndex}","${r.raw.empId || ""}","${r.raw.fName || ""}","${r.raw.lName || ""}","${r.raw.deptCodeInput || ""}","${errs}"\r\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `ethiore_rejected_import_records.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Execute Bulk Import for Valid Records
  const handleExecuteImport = async () => {
    const validRows = importRows.filter(r => r.isValid && r.employeeObj);
    if (validRows.length === 0) {
      showError("No valid employee records are ready to import. Fix the highlighted CSV errors first.");
      return;
    }

    setIsProcessingImport(true);

    const validEmps = validRows.map(r => r.employeeObj!).filter(Boolean);

    let success = 0;
    let fail = 0;
    let errorsList: string[] = [];

    if (onAddEmployeesBulk) {
      const result = await onAddEmployeesBulk(validEmps);
      success = result.successCount;
      fail = result.failCount + (importRows.length - validRows.length);
      errorsList = result.failedErrors;
    } else {
      for (const emp of validEmps) {
        const ok = await Promise.resolve(onAddEmployee(emp));
        if (ok) {
          success++;
        } else {
          fail++;
        }
      }
      fail += (importRows.length - validRows.length);
    }

    onLogAction(
      "Employee",
      "Bulk Employee CSV Import",
      `${success} Records`,
      `Operator ${currentUser?.email} executed bulk CSV import. Successfully imported ${success} employees, ${fail} failed.`
    );

    setImportSuccessCount(success);
    setImportFailCount(fail);
    setImportErrors(errorsList);
    setIsProcessingImport(false);
    setImportModalOpen(false);
    setImportSummaryOpen(true);
  };

  const buildEmployeeReportPayload = (): ReportExportPayload => {
    const deptName = departments.find(d => d.id === filterDepartment)?.name || "All Departments";
    const activeCount = filteredEmployees.filter(e => e.status === "Active").length;
    const inactiveCount = filteredEmployees.filter(e => e.status === "Inactive").length;
    return {
      reportTitle: "Employee Master Directory Report",
      filePrefix: "Employee_Report",
      reportSubtitle: `Status: ${filterStatus || "All Statuses"} | Type: ${filterType || "All Types"}${searchTerm ? ` | Search: "${searchTerm}"` : ""}`,
      departmentOrUnit: deptName,
      generatedAt: formatReportDateTime(),
      generatedBy: currentUser?.fullName || currentUser?.email,
      orientation: "landscape",
      summaryMetrics: [
        { label: "Total Personnel", value: `${filteredEmployees.length}` },
        { label: "Active Staff", value: `${activeCount}` },
        { label: "Inactive Staff", value: `${inactiveCount}` }
      ],
      columns: [
        { header: "Employee ID" },
        { header: "Full Name" },
        { header: "Department" },
        { header: "Position" },
        { header: "Type", align: "center" },
        { header: "Hire Date" },
        { header: limitedView ? "Work Email" : "Phone" },
        { header: "Status", align: "center" }
      ],
      rows: filteredEmployees.map(e => {
        const dName = departments.find(d => d.id === e.departmentId)?.name || e.departmentId;
        return [
          e.employeeId,
          e.fullName,
          dName,
          e.position || "-",
          e.employmentType,
          e.hireDate,
          limitedView ? (e.email || "-") : (e.phoneNumber || "-"),
          e.status
        ];
      }),
      totalsRow: [
        "TOTAL",
        `${filteredEmployees.length} Employees`,
        "",
        "",
        "",
        "",
        "",
        `${activeCount} Active`
      ],
      emptyMessage: "No employees matching filter requirements found."
    };
  };

  const handleExportCSV = () => {
    let csvContent = "data:text/csv;charset=utf-8,";
    if (limitedView) {
      csvContent += "Employee ID,Full Name,Gender,Department,Position,Employment Type,Status,Email,Hire Date\r\n";
      filteredEmployees.forEach(e => {
        const deptName = departments.find(d => d.id === e.departmentId)?.name || e.departmentId;
        csvContent += `"${e.employeeId}","${e.fullName}","${e.gender}","${deptName}","${e.position}","${e.employmentType}","${e.status}","${e.email}","${e.hireDate}"\r\n`;
      });
    } else {
      csvContent += "Employee ID,Full Name,Gender,Department,Position,Employment Type,Status,Email,Phone,Hire Date\r\n";
      filteredEmployees.forEach(e => {
        const deptName = departments.find(d => d.id === e.departmentId)?.name || e.departmentId;
        csvContent += `"${e.employeeId}","${e.fullName}","${e.gender}","${deptName}","${e.position}","${e.employmentType}","${e.status}","${e.email}","${e.phoneNumber}","${e.hireDate}"\r\n`;
      });
    }

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `ethiore_employees_${filterStatus || "all"}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (currentUser?.role === "Accountant") {
      onLogAction(
        "Employee",
        "Export Employee Directory",
        `${filteredEmployees.length} Records`,
        `Accountant exported Employee Directory CSV (${filteredEmployees.length} records)`
      );
    }
  };

  if (currentUser?.role === "Employee") {
    const myEmp = resolveOwnEmployeeRecord(currentUser, employees);

    if (!myEmp) {
      return (
        <div className="p-8 bg-amber-50 border border-amber-200 rounded-2xl text-center space-y-4 max-w-md mx-auto my-12 animate-in fade-in duration-200">
          <AlertCircle className="h-12 w-12 text-amber-600 mx-auto" />
          <h3 className="text-base font-extrabold text-amber-950">No Matching Employee Record Found</h3>
          <p className="text-xs font-medium text-amber-800 leading-relaxed">
            No employee record is currently linked to your registered email address ({currentUser.email}). Please contact HR Administration to link your employee profile.
          </p>
        </div>
      );
    }

    const dept = departments.find(d => d.id === myEmp.departmentId);
    const myFamily = familyMembers.filter(f => f.employeeId === myEmp.employeeId);

    return (
      <div className="space-y-6 max-w-4xl mx-auto animate-in fade-in duration-200">
        <div className="bg-gradient-to-r from-[#002B5B] to-[#001F44] text-white p-6 rounded-2xl shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-full bg-[#FED100] text-[#002B5B] flex items-center justify-center font-black text-xl border-2 border-white/40 shadow-inner">
              {myEmp.firstName.charAt(0)}{myEmp.lastName.charAt(0)}
            </div>
            <div>
              <h2 className="text-xl font-black text-white">{myEmp.fullName}</h2>
              <p className="text-xs text-[#FED100] font-bold mt-0.5">{myEmp.position} • {dept?.name || myEmp.departmentId}</p>
              <div className="flex items-center gap-3 text-[11px] text-slate-300 font-medium mt-1">
                <span>ID: {myEmp.employeeId}</span>
                <span>•</span>
                <span>Email: {myEmp.email}</span>
              </div>
            </div>
          </div>

          <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
            {myEmp.status} Employee
          </span>
        </div>

        {/* Detailed Profile Sections */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Personal Information */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
            <h3 className="font-extrabold text-xs uppercase tracking-wider text-[#002B5B] border-b pb-2">
              Personal Information
            </h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Full Name</span>
                <span className="font-bold text-slate-800">{myEmp.fullName}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Gender</span>
                <span className="font-bold text-slate-800">{myEmp.gender}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Date of Birth</span>
                <span className="font-bold text-slate-800">{myEmp.dob}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Phone Number</span>
                <span className="font-bold text-slate-800">{myEmp.phoneNumber}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500 font-medium">Address</span>
                <span className="font-bold text-slate-800">{myEmp.address}</span>
              </div>
            </div>
          </div>

          {/* Employment Details */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
            <h3 className="font-extrabold text-xs uppercase tracking-wider text-[#002B5B] border-b pb-2">
              Employment Details
            </h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Department</span>
                <span className="font-bold text-slate-800">{dept?.name || myEmp.departmentId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Position / Title</span>
                <span className="font-bold text-slate-800">{myEmp.position}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Employment Type</span>
                <span className="font-bold text-slate-800">{myEmp.employmentType}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Date of Hire</span>
                <span className="font-bold text-slate-800">{myEmp.hireDate}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500 font-medium">Status</span>
                <span className="font-bold text-emerald-700">{myEmp.status}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Registered Family Members */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
          <h3 className="font-extrabold text-xs uppercase tracking-wider text-[#002B5B] border-b pb-2">
            Registered Family Dependents ({myFamily.length})
          </h3>
          {myFamily.length === 0 ? (
            <p className="text-xs text-slate-400 font-medium py-2">No family dependents registered.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {myFamily.map(f => (
                <div key={f.id} className="p-3 bg-slate-50 border rounded-lg text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">{f.fullName}</span>
                    <span className="px-2 py-0.5 bg-primary-custom/10 text-[#002B5B] font-extrabold text-[10px] rounded">
                      {f.relationship}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium">DOB: {f.dob} • Gender: {f.gender}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
          {/* Header and Add Button */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h2 className="text-xl font-extrabold text-slate-800 tracking-tight">Employee Directory</h2>
              <p className="text-xs text-slate-500 mt-1">Manage, search, and register operational personnel folders.</p>
            </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          {canCreate && canUseBulkImportSub && (
            <button
              onClick={() => {
                setImportRows([]);
                setSelectedFileName("");
                setImportModalOpen(true);
              }}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all"
              id="btn-import-employees-trigger"
            >
              <Upload className="h-4 w-4" />
              <span>Import CSV</span>
            </button>
          )}
          {canPrint && (
            <ReportPrintButton
              printData={buildEmployeeReportPayload}
              companyConfig={companyConfig}
              id="btn-print-employees"
              onPrint={() => {
                if (currentUser?.role === "Accountant") {
                  onLogAction("Employee", "Print Employee Directory", `${filteredEmployees.length} Records`, "Accountant printed Employee Directory report");
                }
              }}
            />
          )}
          {canExport && (
            <>
              <ReportPDFExportButton
                reportData={buildEmployeeReportPayload}
                companyConfig={companyConfig}
                id="btn-pdf-employees"
                onExport={() => {
                  if (currentUser?.role === "Accountant") {
                    onLogAction("Employee", "Export Employee PDF", `${filteredEmployees.length} Records`, "Accountant exported Employee Directory PDF");
                  }
                }}
              />
              <button
                onClick={handleExportCSV}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-2xs transition-all"
                id="btn-export-employees"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Export Excel</span>
              </button>
            </>
          )}
          {canCreate && canUseEnrollmentSub && (
            <button
              onClick={handleOpenAdd}
              className="flex-2 sm:flex-initial flex items-center justify-center gap-1.5 px-4 py-1.5 bg-primary-custom hover:opacity-95 text-white text-xs font-bold rounded-lg shadow-sm transition-all"
              id="btn-add-employee-trigger"
            >
              <Plus className="h-4 w-4" />
              <span>Add Employee</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border rounded-lg p-4 shadow-2xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search bar */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by Employee ID, Name, Job Title..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 border rounded-lg text-xs ring-primary-custom"
            />
          </div>
          
          {/* Department Filter */}
          <div className="w-full md:w-48">
            <select
              value={filterDepartment}
              onChange={(e) => setFilterDepartment(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom"
            >
              <option value="">All Departments</option>
              {departments.map(dept => (
                <option key={dept.id} value={dept.id}>
                  {dept.name}
                </option>
              ))}
            </select>
          </div>

          {/* Type Filter */}
          <div className="w-full md:w-40">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom"
            >
              <option value="">All Types</option>
              <option value="Permanent">Permanent</option>
              <option value="Contract">Contract</option>
              <option value="Temporary">Temporary</option>
              <option value="Intern">Intern</option>
            </select>
          </div>

          {/* Status Filter */}
          <div className="w-full md:w-40">
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom font-bold"
            >
              <option value="Active">Active Folders</option>
              <option value="Inactive">Inactive/Archived</option>
              <option value="">All Employee folders</option>
            </select>
          </div>
        </div>
      </div>

      {/* Directory Table */}
      <div className="bg-white border rounded-lg overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="px-6 py-3">Employee ID</th>
                <th className="px-6 py-3">Full Name</th>
                <th className="px-6 py-3">Department</th>
                <th className="px-6 py-3">Job Title / Position</th>
                <th className="px-6 py-3">Type</th>
                <th className="px-6 py-3">{limitedView ? "Work Email" : "Phone"}</th>
                <th className="px-6 py-3 text-center">Status</th>
                <th className="px-6 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-12 text-slate-400 font-medium">
                    No employees matching filter requirements found.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map(emp => {
                  const dept = departments.find(d => d.id === emp.departmentId);
                  return (
                    <tr key={emp.employeeId} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-3.5 font-bold text-primary-custom">{emp.employeeId}</td>
                      <td className="px-6 py-3.5 font-semibold text-slate-800">{emp.fullName}</td>
                      <td className="px-6 py-3.5 text-slate-600 font-medium">{dept ? dept.name : emp.departmentId}</td>
                      <td className="px-6 py-3.5 text-slate-600 font-medium">{emp.position}</td>
                      <td className="px-6 py-3.5">
                        <span className="bg-slate-100 text-slate-700 font-semibold px-2 py-0.5 rounded-full text-[10px]">
                          {emp.employmentType}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-slate-500 font-medium">{limitedView ? (emp.email || "-") : emp.phoneNumber}</td>
                      <td className="px-6 py-3.5 text-center">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          emp.status === "Active" 
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200" 
                            : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}>
                          {emp.status}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => handleOpenView(emp)}
                          className="p-1 text-slate-400 hover:text-primary-custom hover:bg-slate-100 rounded-md transition-colors inline-block"
                          title="View Personnel Folder"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {(canEdit || canDelete) && (
                          <>
                            {canEdit && (
                              <>
                                <button
                                  onClick={() => handleOpenEdit(emp)}
                                  className="p-1 text-slate-400 hover:text-amber-600 hover:bg-slate-100 rounded-md transition-colors inline-block"
                                  title="Edit Folder"
                                >
                                  <Edit className="h-4 w-4" />
                                </button>
                                <button
                                  onClick={() => handleToggleStatus(emp)}
                                  className={`p-1 rounded-md transition-colors inline-block ${
                                    emp.status === "Active" 
                                      ? "text-slate-400 hover:text-rose-600 hover:bg-rose-50" 
                                      : "text-slate-400 hover:text-emerald-600 hover:bg-emerald-50"
                                  }`}
                                  title={emp.status === "Active" ? "Deactivate Employee" : "Reactivate Employee"}
                                >
                                  {emp.status === "Active" ? <UserX className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                                </button>
                              </>
                            )}
                            {canDelete && (
                              <button
                                onClick={() => handleDeleteClick(emp)}
                                className="p-1 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors inline-block"
                                title="Delete Record (Archive)"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ADD EMPLOYEE MODAL */}
      {addModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full my-8 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-6 py-4 flex items-center justify-between border-b">
              <h3 className="font-extrabold text-sm tracking-wide uppercase">Enroll New Employee Folder</h3>
              <button onClick={closeAddModal} className="text-white/80 hover:text-white rounded-full p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>
            
            <form onSubmit={handleAddSubmit} noValidate className="p-6 space-y-6">
              {(formError || Object.keys(fieldErrors).length > 0) && (
                <ValidationSummary errors={fieldErrors} message={formError} />
              )}
              {formSuccess && (
                <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold">
                  {formSuccess}
                </div>
              )}

              {/* Grid 1: Basic Identifiers */}
              <div className="space-y-4">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">1. Basic Identification</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employee ID <span className="text-rose-500">*</span></label>
                    <input
                      data-field="employeeId"
                      type="text"
                      placeholder="e.g. ER/0029"
                      autoComplete="off"
                      spellCheck={false}
                      value={employeeId}
                      onChange={(e) => {
                        setEmployeeId(e.target.value);
                        if (fieldErrors.employeeId) setFieldErrors(p => ({ ...p, employeeId: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.employeeId), "w-full px-3 py-2 border rounded-lg text-xs font-bold ring-primary-custom")}
                    />
                    <p className="text-[10px] text-slate-500">Enter official HR ID verbatim (e.g. ER/0029, 0041).</p>
                    <FormFieldError error={fieldErrors.employeeId} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Gender <span className="text-rose-500">*</span></label>
                    <select
                      data-field="gender"
                      value={gender}
                      onChange={(e) => {
                        setGender(e.target.value as "Male" | "Female");
                        if (fieldErrors.gender) setFieldErrors(p => ({ ...p, gender: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.gender), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom")}
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                    <FormFieldError error={fieldErrors.gender} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Date of Birth <span className="text-rose-500">*</span></label>
                    <input
                      data-field="dob"
                      type="date"
                      value={dob}
                      onChange={(e) => {
                        setDob(e.target.value);
                        if (fieldErrors.dob) setFieldErrors(p => ({ ...p, dob: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.dob), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.dob} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">First Name <span className="text-rose-500">*</span></label>
                    <input
                      data-field="firstName"
                      type="text"
                      value={firstName}
                      onChange={(e) => {
                        setFirstName(e.target.value);
                        if (fieldErrors.firstName) setFieldErrors(p => ({ ...p, firstName: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.firstName), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.firstName} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Middle Name</label>
                    <input
                      type="text"
                      value={middleName}
                      onChange={(e) => setMiddleName(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Last Name <span className="text-rose-500">*</span></label>
                    <input
                      data-field="lastName"
                      type="text"
                      value={lastName}
                      onChange={(e) => {
                        setLastName(e.target.value);
                        if (fieldErrors.lastName) setFieldErrors(p => ({ ...p, lastName: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.lastName), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.lastName} />
                  </div>
                </div>
              </div>

              {/* Grid 2: Contact Info */}
              <div className="space-y-4">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">2. Contact Details</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Work Email <span className="text-rose-500">*</span></label>
                    <input
                      data-field="email"
                      type="email"
                      placeholder="name@ethiopianre.com"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (fieldErrors.email) setFieldErrors(p => ({ ...p, email: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.email), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.email} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Phone Number <span className="text-rose-500">*</span></label>
                    <input
                      data-field="phoneNumber"
                      type="text"
                      placeholder="+251-9..."
                      value={phoneNumber}
                      onChange={(e) => {
                        setPhoneNumber(e.target.value);
                        if (fieldErrors.phoneNumber) setFieldErrors(p => ({ ...p, phoneNumber: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.phoneNumber), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.phoneNumber} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Alternative Phone</label>
                    <input
                      data-field="altPhoneNumber"
                      type="text"
                      value={altPhoneNumber}
                      onChange={(e) => {
                        setAltPhoneNumber(e.target.value);
                        if (fieldErrors.altPhoneNumber) setFieldErrors(p => ({ ...p, altPhoneNumber: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.altPhoneNumber), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.altPhoneNumber} />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Residential Address</label>
                  <input
                    data-field="address"
                    type="text"
                    placeholder="Woreda, House No, Area Name..."
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                  />
                </div>
              </div>

              {/* Grid 3: Assignment & Contract */}
              <div className="space-y-4">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">3. Employment &amp; Structural Placement</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Department Placement <span className="text-rose-500">*</span></label>
                    <select
                      data-field="departmentId"
                      value={departmentId}
                      onChange={(e) => {
                        setDepartmentId(e.target.value);
                        if (fieldErrors.departmentId) setFieldErrors(p => ({ ...p, departmentId: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.departmentId), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom font-bold")}
                    >
                      <option value="">-- Select Department --</option>
                      {activeDepartments.map(dept => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name} ({dept.code})
                        </option>
                      ))}
                    </select>
                    <FormFieldError error={fieldErrors.departmentId} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Job Title / Position <span className="text-rose-500">*</span></label>
                    <input
                      data-field="position"
                      type="text"
                      placeholder="e.g. Senior Underwriter"
                      value={position}
                      onChange={(e) => {
                        setPosition(e.target.value);
                        if (fieldErrors.position) setFieldErrors(p => ({ ...p, position: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.position), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.position} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employment Type <span className="text-rose-500">*</span></label>
                    <select
                      value={employmentType}
                      onChange={(e) => setEmploymentType(e.target.value as any)}
                      className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom font-semibold"
                    >
                      <option value="Permanent">Permanent</option>
                      <option value="Contract">Contract</option>
                      <option value="Temporary">Temporary</option>
                      <option value="Intern">Intern</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Hire Date <span className="text-rose-500">*</span></label>
                    <input
                      data-field="hireDate"
                      type="date"
                      value={hireDate}
                      onChange={(e) => {
                        setHireDate(e.target.value);
                        if (fieldErrors.hireDate) setFieldErrors(p => ({ ...p, hireDate: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.hireDate), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.hireDate} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employee Category</label>
                    <input
                      type="text"
                      placeholder="e.g. Executive, Officer"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Reporting Manager</label>
                    <input
                      type="text"
                      placeholder="e.g. Director of Underwriting"
                      value={reportingManager}
                      onChange={(e) => setReportingManager(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employee Photograph</label>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        placeholder="Photo URL or upload"
                        value={photoUrl}
                        onChange={(e) => setPhotoUrl(e.target.value)}
                        className="flex-1 px-3 py-2 border rounded-lg text-xs"
                      />
                      <label className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border rounded-lg text-xs font-bold cursor-pointer inline-flex items-center gap-1 shrink-0">
                        <Upload className="h-3.5 w-3.5 text-primary-custom" />
                        <span>{photoUploading ? "..." : "Upload"}</span>
                        <input type="file" accept="image/*" onChange={handlePhotoUpload} disabled={photoUploading} className="hidden" />
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Grid 4: Qualifications, Emergency Contacts & History */}
              <div className="space-y-3">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">4. Qualifications, Emergency Contacts &amp; Career History</p>
                <div className="space-y-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Educational Qualifications ({educationList.length})</span>
                    <button
                      type="button"
                      onClick={() => setEducationList(p => [...p, { id: `EDU_${Date.now()}`, qualification: "", fieldOfStudy: "", institution: "", graduationYear: "" }])}
                      className="text-[11px] font-bold text-primary-custom hover:underline"
                    >
                      + Add Education
                    </button>
                  </div>
                  {educationList.map((ed, idx) => (
                    <div key={ed.id} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center">
                      <input type="text" placeholder="Degree / Diploma" value={ed.qualification} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, qualification: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Field of Study" value={ed.fieldOfStudy} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, fieldOfStudy: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Institution" value={ed.institution} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, institution: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Year" value={ed.graduationYear} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, graduationYear: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <button type="button" onClick={() => setEducationList(p => p.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px] font-bold">Remove</button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Emergency Contacts ({emergencyList.length})</span>
                    <button
                      type="button"
                      onClick={() => setEmergencyList(p => [...p, { id: `EC_${Date.now()}`, fullName: "", relationship: "", phoneNumber: "" }])}
                      className="text-[11px] font-bold text-primary-custom hover:underline"
                    >
                      + Add Emergency Contact
                    </button>
                  </div>
                  {emergencyList.map((ec, idx) => (
                    <div key={ec.id} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                      <input type="text" placeholder="Contact Name" value={ec.fullName} onChange={(e) => setEmergencyList(p => p.map((x, i) => i === idx ? { ...x, fullName: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Relationship" value={ec.relationship} onChange={(e) => setEmergencyList(p => p.map((x, i) => i === idx ? { ...x, relationship: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Phone Number" value={ec.phoneNumber} onChange={(e) => setEmergencyList(p => p.map((x, i) => i === idx ? { ...x, phoneNumber: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <button type="button" onClick={() => setEmergencyList(p => p.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px] font-bold">Remove</button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Employment History ({historyList.length})</span>
                    <button
                      type="button"
                      onClick={() => setHistoryList(p => [...p, { id: `EH_${Date.now()}`, title: "", departmentOrOrganization: "", startDate: "", endDate: "" }])}
                      className="text-[11px] font-bold text-primary-custom hover:underline"
                    >
                      + Add History Entry
                    </button>
                  </div>
                  {historyList.map((eh, idx) => (
                    <div key={eh.id} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center">
                      <input type="text" placeholder="Role / Title" value={eh.title} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, title: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Dept / Org" value={eh.departmentOrOrganization} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, departmentOrOrganization: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="date" value={eh.startDate} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, startDate: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="date" value={eh.endDate || ""} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, endDate: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <button type="button" onClick={() => setHistoryList(p => p.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px] font-bold">Remove</button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t">
                <button
                  type="button"
                  onClick={closeAddModal}
                  className="px-4 py-2 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs font-extrabold text-white bg-primary-custom hover:opacity-90 rounded-lg flex items-center gap-1.5 transition-all shadow-xs disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  {isSubmitting ? "Saving..." : "Save Registration"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT EMPLOYEE MODAL */}
      {editModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full my-8 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-6 py-4 flex items-center justify-between border-b">
              <h3 className="font-extrabold text-sm tracking-wide uppercase">Edit Employee Folder: {employeeId}</h3>
              <button onClick={() => setEditModalOpen(false)} className="text-white/80 hover:text-white rounded-full p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>
            
            <form onSubmit={handleEditSubmit} noValidate className="p-6 space-y-6">
              {(formError || Object.keys(fieldErrors).length > 0) && (
                <ValidationSummary errors={fieldErrors} message={formError} />
              )}
              {formSuccess && (
                <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold">
                  {formSuccess}
                </div>
              )}

              {/* Section 1 */}
              <div className="space-y-4">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">1. Identity &amp; Bio</p>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Official Employee ID (Immutable)</span>
                    <span className="text-sm font-black text-primary-custom">{employeeId}</span>
                    <span className="text-[10px] text-slate-500 block">Permanent ownership key across all HR, payroll, leave, and self-service records.</span>
                  </div>
                  {currentUser?.role === "Administrator" && onReassignEmployeeId && (
                    <button
                      type="button"
                      onClick={() => {
                        setReassignNewId("");
                        setReassignReason("");
                        setReassignError("");
                        setReassignModalOpen(true);
                      }}
                      className="px-3 py-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg shrink-0"
                    >
                      Reassign Official ID
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Gender <span className="text-rose-500">*</span></label>
                    <select
                      data-field="gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value as "Male" | "Female")}
                      className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Date of Birth <span className="text-rose-500">*</span></label>
                    <input
                      data-field="dob"
                      type="date"
                      value={dob}
                      onChange={(e) => {
                        setDob(e.target.value);
                        if (fieldErrors.dob) setFieldErrors(p => ({ ...p, dob: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.dob), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.dob} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">First Name <span className="text-rose-500">*</span></label>
                    <input
                      data-field="firstName"
                      type="text"
                      value={firstName}
                      onChange={(e) => {
                        setFirstName(e.target.value);
                        if (fieldErrors.firstName) setFieldErrors(p => ({ ...p, firstName: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.firstName), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.firstName} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Middle Name</label>
                    <input
                      type="text"
                      value={middleName}
                      onChange={(e) => setMiddleName(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Last Name <span className="text-rose-500">*</span></label>
                    <input
                      data-field="lastName"
                      type="text"
                      value={lastName}
                      onChange={(e) => {
                        setLastName(e.target.value);
                        if (fieldErrors.lastName) setFieldErrors(p => ({ ...p, lastName: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.lastName), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.lastName} />
                  </div>
                </div>
              </div>

              {/* Section 2 */}
              <div className="space-y-4">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">2. Contacts</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Work Email <span className="text-rose-500">*</span></label>
                    <input
                      data-field="email"
                      type="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (fieldErrors.email) setFieldErrors(p => ({ ...p, email: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.email), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.email} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Phone Number <span className="text-rose-500">*</span></label>
                    <input
                      data-field="phoneNumber"
                      type="text"
                      value={phoneNumber}
                      onChange={(e) => {
                        setPhoneNumber(e.target.value);
                        if (fieldErrors.phoneNumber) setFieldErrors(p => ({ ...p, phoneNumber: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.phoneNumber), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.phoneNumber} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Alternative Phone</label>
                    <input
                      data-field="altPhoneNumber"
                      type="text"
                      value={altPhoneNumber}
                      onChange={(e) => {
                        setAltPhoneNumber(e.target.value);
                        if (fieldErrors.altPhoneNumber) setFieldErrors(p => ({ ...p, altPhoneNumber: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.altPhoneNumber), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.altPhoneNumber} />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-700">Residential Address</label>
                  <input
                    data-field="address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                  />
                </div>
              </div>

              {/* Section 3 */}
              <div className="space-y-4">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">3. Placement &amp; Lifecycle</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Department Assignment <span className="text-rose-500">*</span></label>
                    <select
                      data-field="departmentId"
                      value={departmentId}
                      onChange={(e) => {
                        setDepartmentId(e.target.value);
                        if (fieldErrors.departmentId) setFieldErrors(p => ({ ...p, departmentId: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.departmentId), "w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom font-bold")}
                    >
                      <option value="">-- Select Department --</option>
                      {activeDepartments.map(dept => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name} ({dept.code})
                        </option>
                      ))}
                    </select>
                    <FormFieldError error={fieldErrors.departmentId} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Job Title / Position <span className="text-rose-500">*</span></label>
                    <input
                      data-field="position"
                      type="text"
                      value={position}
                      onChange={(e) => {
                        setPosition(e.target.value);
                        if (fieldErrors.position) setFieldErrors(p => ({ ...p, position: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.position), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.position} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employment Type <span className="text-rose-500">*</span></label>
                    <select
                      value={employmentType}
                      onChange={(e) => setEmploymentType(e.target.value as any)}
                      className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom font-semibold"
                    >
                      <option value="Permanent">Permanent</option>
                      <option value="Contract">Contract</option>
                      <option value="Temporary">Temporary</option>
                      <option value="Intern">Intern</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Hire Date <span className="text-rose-500">*</span></label>
                    <input
                      data-field="hireDate"
                      type="date"
                      value={hireDate}
                      onChange={(e) => {
                        setHireDate(e.target.value);
                        if (fieldErrors.hireDate) setFieldErrors(p => ({ ...p, hireDate: "" }));
                      }}
                      className={fieldInputClass(Boolean(fieldErrors.hireDate), "w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom")}
                    />
                    <FormFieldError error={fieldErrors.hireDate} />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employment Status</label>
                    <select
                      value={empStatus}
                      onChange={(e) => setEmpStatus(e.target.value as any)}
                      className="w-full px-3 py-2 border rounded-lg text-xs bg-white ring-primary-custom font-bold"
                    >
                      <option value="Active">Active Folder</option>
                      <option value="Inactive">Inactive Folder</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Reporting Manager</label>
                    <input
                      type="text"
                      placeholder="e.g. Director of Underwriting"
                      value={reportingManager}
                      onChange={(e) => setReportingManager(e.target.value)}
                      className="w-full px-3 py-2 border rounded-lg text-xs ring-primary-custom"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-700">Employee Photograph</label>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        placeholder="Photo URL or upload"
                        value={photoUrl}
                        onChange={(e) => setPhotoUrl(e.target.value)}
                        className="flex-1 px-3 py-2 border rounded-lg text-xs"
                      />
                      <label className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border rounded-lg text-xs font-bold cursor-pointer inline-flex items-center gap-1 shrink-0">
                        <Upload className="h-3.5 w-3.5 text-primary-custom" />
                        <span>{photoUploading ? "..." : "Upload"}</span>
                        <input type="file" accept="image/*" onChange={handlePhotoUpload} disabled={photoUploading} className="hidden" />
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 4 */}
              <div className="space-y-3">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b pb-1">4. Qualifications, Emergency Contacts &amp; Career History</p>
                <div className="space-y-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Educational Qualifications ({educationList.length})</span>
                    <button
                      type="button"
                      onClick={() => setEducationList(p => [...p, { id: `EDU_${Date.now()}`, qualification: "", fieldOfStudy: "", institution: "", graduationYear: "" }])}
                      className="text-[11px] font-bold text-primary-custom hover:underline"
                    >
                      + Add Education
                    </button>
                  </div>
                  {educationList.map((ed, idx) => (
                    <div key={ed.id} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center">
                      <input type="text" placeholder="Degree / Diploma" value={ed.qualification} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, qualification: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Field of Study" value={ed.fieldOfStudy} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, fieldOfStudy: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Institution" value={ed.institution} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, institution: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Year" value={ed.graduationYear} onChange={(e) => setEducationList(p => p.map((x, i) => i === idx ? { ...x, graduationYear: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <button type="button" onClick={() => setEducationList(p => p.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px] font-bold">Remove</button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Emergency Contacts ({emergencyList.length})</span>
                    <button
                      type="button"
                      onClick={() => setEmergencyList(p => [...p, { id: `EC_${Date.now()}`, fullName: "", relationship: "", phoneNumber: "" }])}
                      className="text-[11px] font-bold text-primary-custom hover:underline"
                    >
                      + Add Emergency Contact
                    </button>
                  </div>
                  {emergencyList.map((ec, idx) => (
                    <div key={ec.id} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                      <input type="text" placeholder="Contact Name" value={ec.fullName} onChange={(e) => setEmergencyList(p => p.map((x, i) => i === idx ? { ...x, fullName: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Relationship" value={ec.relationship} onChange={(e) => setEmergencyList(p => p.map((x, i) => i === idx ? { ...x, relationship: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Phone Number" value={ec.phoneNumber} onChange={(e) => setEmergencyList(p => p.map((x, i) => i === idx ? { ...x, phoneNumber: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <button type="button" onClick={() => setEmergencyList(p => p.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px] font-bold">Remove</button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">Employment History ({historyList.length})</span>
                    <button
                      type="button"
                      onClick={() => setHistoryList(p => [...p, { id: `EH_${Date.now()}`, title: "", departmentOrOrganization: "", startDate: "", endDate: "" }])}
                      className="text-[11px] font-bold text-primary-custom hover:underline"
                    >
                      + Add History Entry
                    </button>
                  </div>
                  {historyList.map((eh, idx) => (
                    <div key={eh.id} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center">
                      <input type="text" placeholder="Role / Title" value={eh.title} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, title: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="text" placeholder="Dept / Org" value={eh.departmentOrOrganization} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, departmentOrOrganization: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="date" value={eh.startDate} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, startDate: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <input type="date" value={eh.endDate || ""} onChange={(e) => setHistoryList(p => p.map((x, i) => i === idx ? { ...x, endDate: e.target.value } : x))} className="px-2 py-1.5 border rounded text-xs bg-white" />
                      <button type="button" onClick={() => setHistoryList(p => p.filter((_, i) => i !== idx))} className="text-rose-600 text-[11px] font-bold">Remove</button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs font-extrabold text-white bg-primary-custom hover:opacity-90 rounded-lg flex items-center gap-1.5 transition-all shadow-xs disabled:opacity-50"
                >
                  <Save className="h-4 w-4 text-accent-custom" />
                  {isSubmitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VIEW PERSONNEL FOLDER MODAL */}
      {detailModalOpen && selectedEmployee && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header banner */}
            <div className="bg-primary-custom text-white px-6 py-5 border-b flex justify-between items-start gap-4">
              <div className="flex items-center gap-3.5">
                {selectedEmployee.photoUrl && (
                  <img
                    src={selectedEmployee.photoUrl}
                    alt={selectedEmployee.fullName}
                    className="h-14 w-14 rounded-full object-cover border-2 border-accent-custom shrink-0"
                    referrerPolicy="no-referrer"
                  />
                )}
                <div>
                  <span className="inline-block text-[9px] font-bold bg-accent-custom text-slate-900 px-2.5 py-0.5 rounded-full uppercase tracking-wider mb-2">
                    {selectedEmployee.employeeId}
                  </span>
                  <h3 className="font-extrabold text-base tracking-tight leading-none text-white">{selectedEmployee.fullName}</h3>
                  <p className="text-xs text-slate-300 mt-1 font-semibold uppercase">{selectedEmployee.position}</p>
                </div>
              </div>
              <button 
                onClick={() => setDetailModalOpen(false)} 
                className="text-white/80 hover:text-white rounded-full p-1.5 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Profile body details */}
            <div className="p-6 space-y-6">
              {limitedView && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[11px] font-semibold text-amber-900 flex items-center gap-2">
                  <EyeOff className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>Limited Directory View: Personal HR details (date of birth, residential address, private phones, dependents, and HR document files) are hidden for financial/accounting access.</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Side 1: General Info */}
                <div className="space-y-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Identification</p>
                    <div className="grid grid-cols-2 gap-4 mt-2 text-xs">
                      <div>
                        <span className="text-slate-400 block">Gender</span>
                        <span className="font-bold text-slate-800">{selectedEmployee.gender}</span>
                      </div>
                      {!limitedView && (
                        <div>
                          <span className="text-slate-400 block">Date of Birth</span>
                          <span className="font-bold text-slate-800">{selectedEmployee.dob}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Contact Files</p>
                    <div className="space-y-2 mt-2 text-xs">
                      <div>
                        <span className="text-slate-400 block">Work Email Address</span>
                        <span className="font-bold text-slate-800">{selectedEmployee.email || "N/A"}</span>
                      </div>
                      {!limitedView && (
                        <>
                          <div>
                            <span className="text-slate-400 block">Phone Numbers</span>
                            <span className="font-bold text-slate-800">{selectedEmployee.phoneNumber}</span>
                            {selectedEmployee.altPhoneNumber && (
                              <span className="text-slate-500 font-medium block">Alt: {selectedEmployee.altPhoneNumber}</span>
                            )}
                          </div>
                          <div>
                            <span className="text-slate-400 block">Address Coordinates</span>
                            <span className="font-bold text-slate-800">{selectedEmployee.address}</span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Side 2: Corporate details */}
                <div className="space-y-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Employment Details</p>
                    <div className="space-y-2 mt-2 text-xs">
                      <div>
                        <span className="text-slate-400 block">Department</span>
                        <span className="font-bold text-slate-800 text-sm">
                          {departments.find(d => d.id === selectedEmployee.departmentId)?.name || selectedEmployee.departmentId}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Contract Type</span>
                        <span className="bg-slate-100 text-slate-800 text-[10px] font-bold px-2 py-0.5 rounded-full mt-1 inline-block">
                          {selectedEmployee.employmentType}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Date of Hiring</span>
                        <span className="font-bold text-slate-800">{selectedEmployee.hireDate}</span>
                      </div>
                      {selectedEmployee.reportingManager && (
                        <div>
                          <span className="text-slate-400 block">Reporting Manager</span>
                          <span className="font-bold text-slate-800">{selectedEmployee.reportingManager}</span>
                        </div>
                      )}
                      <div>
                        <span className="text-slate-400 block">Status</span>
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold mt-1 ${
                          selectedEmployee.status === "Active" 
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200" 
                            : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}>
                          {selectedEmployee.status}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!limitedView && (
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Internal Audit Footprint</p>
                      <div className="grid grid-cols-2 gap-3 mt-2 text-[11px]">
                        <div>
                          <span className="text-slate-400 block">Created By</span>
                          <span className="font-semibold text-slate-600 truncate block">{selectedEmployee.createdBy}</span>
                          <span className="text-[10px] text-slate-400 block font-medium">{selectedEmployee.createdDate}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Last Updated By</span>
                          <span className="font-semibold text-slate-600 truncate block">{selectedEmployee.updatedBy}</span>
                          <span className="text-[10px] text-slate-400 block font-medium">{selectedEmployee.updatedDate}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {!limitedView && ((selectedEmployee.education?.length || 0) > 0 || (selectedEmployee.emergencyContacts?.length || 0) > 0 || (selectedEmployee.employmentHistory?.length || 0) > 0) && (
                    <div className="pt-4 border-t border-slate-100 col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Education</p>
                        {(selectedEmployee.education || []).length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic">None recorded</p>
                        ) : (
                          <div className="space-y-1">
                            {selectedEmployee.education!.map(ed => (
                              <div key={ed.id} className="p-2 bg-slate-50 rounded border text-[11px]">
                                <p className="font-bold text-slate-800">{ed.qualification} ({ed.graduationYear})</p>
                                <p className="text-slate-500">{ed.fieldOfStudy} • {ed.institution}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Emergency Contacts</p>
                        {(selectedEmployee.emergencyContacts || []).length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic">None recorded</p>
                        ) : (
                          <div className="space-y-1">
                            {selectedEmployee.emergencyContacts!.map(ec => (
                              <div key={ec.id} className="p-2 bg-slate-50 rounded border text-[11px]">
                                <p className="font-bold text-slate-800">{ec.fullName} ({ec.relationship})</p>
                                <p className="text-slate-500">{ec.phoneNumber}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Employment History</p>
                        {(selectedEmployee.employmentHistory || []).length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic">None recorded</p>
                        ) : (
                          <div className="space-y-1">
                            {selectedEmployee.employmentHistory!.map(eh => (
                              <div key={eh.id} className="p-2 bg-slate-50 rounded border text-[11px]">
                                <p className="font-bold text-slate-800">{eh.title}</p>
                                <p className="text-slate-500">{eh.departmentOrOrganization} ({eh.startDate} – {eh.endDate || "Present"})</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Registered Family Members & Medical Benefits */}
                  {canSeeMedicalDependents && (
                    <div className="pt-4 border-t border-slate-100 col-span-2">
                      {(() => {
                        const empFms = familyMembers.filter(fm => fm.employeeId === selectedEmployee.employeeId);
                        return (
                          <>
                            <div className="flex items-center justify-between mb-2">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                <Heart className="h-3 w-3 text-rose-500" />
                                <span>Registered Family Members &amp; Medical Dependents ({empFms.length})</span>
                              </p>
                            </div>
                            {empFms.length === 0 ? (
                              <p className="text-[11px] text-slate-400 font-medium italic">No family members registered under this employee's medical pool.</p>
                            ) : (
                              <div className="space-y-1.5">
                                {empFms.map(fm => (
                                  <div key={fm.id} className="p-2 bg-slate-50 border border-slate-200/70 rounded-lg flex items-center justify-between text-xs">
                                    <div>
                                      <span className="font-bold text-slate-800">{fm.fullName}</span>
                                      <span className="ml-2 text-[10px] bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded font-medium">{fm.relationship}</span>
                                      <div className="text-[10px] text-slate-400 mt-0.5">
                                        {fm.gender} • DOB: {fm.dob} {fm.phoneNumber ? `• Phone: ${fm.phoneNumber}` : ""}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full ${
                                        fm.medicalEligibility ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
                                      }`}>
                                        {fm.medicalEligibility ? "Eligible" : "Ineligible"}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {/* Linked HR Document Vault Attachments */}
                  {canSeeLinkedDocuments && (
                    <div className="pt-4 border-t border-slate-100 col-span-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Linked HR Documents ({driveAssocs.length})</p>
                      {driveAssocs.length === 0 ? (
                        <p className="text-[11px] text-slate-400 mt-1 font-medium italic">No personnel files or contracts linked yet from the HR Document Vault.</p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                          {driveAssocs.map((assoc) => (
                            <div key={assoc.id} className="p-2 bg-slate-50 border border-slate-200/60 rounded-lg flex items-center justify-between gap-3 text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <FileText className="h-4 w-4 text-sky-500 shrink-0" />
                                <span className="font-semibold text-slate-700 truncate block max-w-[150px]" title={assoc.fileName}>
                                  {assoc.fileName}
                                </span>
                              </div>
                              {assoc.webViewLink && (
                                <a
                                  href={assoc.webViewLink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-1 text-sky-600 hover:text-sky-700 hover:bg-sky-50 rounded transition-all shrink-0"
                                  title="Open Document"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="bg-slate-50 px-6 py-4 border-t flex justify-end gap-2">
              {canEdit && (
                <button
                  onClick={() => {
                    setDetailModalOpen(false);
                    handleOpenEdit(selectedEmployee);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-primary-custom hover:opacity-90 rounded-lg"
                >
                  Edit Folder
                </button>
              )}
              <button
                onClick={() => setDetailModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-200 hover:bg-slate-300 rounded-lg"
              >
                Close Folder
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK CSV IMPORT MODAL */}
      {importModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full my-8 overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[90vh]">
            <div className="bg-primary-custom text-white px-6 py-4 flex items-center justify-between border-b shrink-0">
              <div className="flex items-center gap-2">
                <Upload className="h-5 w-5 text-accent-custom" />
                <h3 className="font-extrabold text-sm tracking-wide uppercase">Bulk Import Employee Folders via CSV</h3>
              </div>
              <button onClick={closeImportModal} className="text-white/80 hover:text-white rounded-full p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-6 overflow-y-auto flex-1">
              {/* Step 1: Template Download & File Upload Area */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="space-y-1 text-center sm:text-left">
                  <h4 className="text-xs font-bold text-slate-800">1. Download System Template &amp; Select File</h4>
                  <p className="text-[11px] text-slate-500">
                    Use our standardized CSV template with Department codes and required fields. Remove the sample row (EMP999) before uploading.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={handleDownloadTemplate}
                    className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold rounded-lg shadow-2xs transition-all"
                  >
                    <Download className="h-4 w-4 text-primary-custom" />
                    <span>Download CSV Template</span>
                  </button>
                </div>
              </div>

              {/* Upload Drop Zone / Input */}
              <div className="border-2 border-dashed border-slate-300 hover:border-primary-custom rounded-xl p-6 text-center transition-colors bg-white">
                <FileUp className="h-8 w-8 text-slate-400 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-700">Select CSV file for batch processing</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Supports standard UTF-8 encoded .csv files</p>
                <div className="mt-3 flex justify-center">
                  <label className="cursor-pointer px-4 py-2 bg-primary-custom hover:opacity-90 text-white text-xs font-bold rounded-lg shadow-2xs transition-all flex items-center gap-2">
                    <Upload className="h-4 w-4 text-accent-custom" />
                    <span>Choose CSV File</span>
                    <input
                      type="file"
                      accept=".csv"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                {selectedFileName && (
                  <div className="mt-3 inline-flex items-center gap-2 px-3 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-full text-xs font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>Selected File: {selectedFileName}</span>
                  </div>
                )}
              </div>

              {/* Step 2: Validation Metrics & Summary Counters */}
              {isProcessingImport && (
                <div className="flex items-center justify-center py-6 gap-2 text-slate-600 text-xs font-bold">
                  <RefreshCw className="h-5 w-5 animate-spin text-primary-custom" />
                  <span>Parsing and validating employee CSV rows...</span>
                </div>
              )}

              {importRows.length > 0 && !isProcessingImport && (
                <div className="space-y-4">
                  {/* Metric Badges */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 bg-slate-100 border border-slate-200 rounded-lg text-center">
                      <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Found</span>
                      <span className="text-lg font-extrabold text-slate-800">{importRows.length}</span>
                    </div>
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-center">
                      <span className="text-[10px] font-bold text-emerald-600 uppercase block">Valid &amp; Ready</span>
                      <span className="text-lg font-extrabold text-emerald-700">
                        {importRows.filter(r => r.isValid).length}
                      </span>
                    </div>
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-center">
                      <span className="text-[10px] font-bold text-rose-600 uppercase block">Invalid / Errors</span>
                      <span className="text-lg font-extrabold text-rose-700">
                        {importRows.filter(r => !r.isValid).length}
                      </span>
                    </div>
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-center">
                      <span className="text-[10px] font-bold text-amber-600 uppercase block">Duplicate IDs</span>
                      <span className="text-lg font-extrabold text-amber-700">{importDuplicateCount}</span>
                    </div>
                  </div>

                  {/* Step 3: Row-by-Row Preview Table */}
                  <div className="border rounded-lg overflow-hidden">
                    <div className="bg-slate-100 px-4 py-2 border-b flex justify-between items-center">
                      <h5 className="text-xs font-extrabold text-slate-700 uppercase tracking-wide">Import Preview &amp; Audit Log Validation</h5>
                      <span className="text-[11px] text-slate-500 font-medium">Row-by-Row Verification</span>
                    </div>
                    <div className="max-h-60 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b text-[10px] font-bold text-slate-500 uppercase sticky top-0">
                          <tr>
                            <th className="px-3 py-2">Row</th>
                            <th className="px-3 py-2">Emp ID</th>
                            <th className="px-3 py-2">Name</th>
                            <th className="px-3 py-2">Dept</th>
                            <th className="px-3 py-2">Gender</th>
                            <th className="px-3 py-2">Type</th>
                            <th className="px-3 py-2 text-center">Status</th>
                            <th className="px-3 py-2">Validation Errors</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {importRows.map((row) => (
                            <tr key={row.rowIndex} className={row.isValid ? "hover:bg-slate-50" : "bg-rose-50/40"}>
                              <td className="px-3 py-2 font-mono text-slate-500">{row.rowIndex}</td>
                              <td className="px-3 py-2 font-bold text-slate-800">{row.raw.empId || "-"}</td>
                              <td className="px-3 py-2 font-semibold text-slate-700">
                                {row.raw.fName} {row.raw.lName}
                              </td>
                              <td className="px-3 py-2 text-slate-600">{row.raw.deptCodeInput || "-"}</td>
                              <td className="px-3 py-2 text-slate-600">{row.raw.gender}</td>
                              <td className="px-3 py-2 text-slate-600">{row.raw.empTypeInput}</td>
                              <td className="px-3 py-2 text-center">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  row.isValid 
                                    ? "bg-emerald-100 text-emerald-800" 
                                    : "bg-rose-100 text-rose-800"
                                }`}>
                                  {row.isValid ? "Valid" : "Invalid"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-[11px] text-rose-700 font-medium max-w-xs">
                                {row.isValid ? (
                                  <span className="text-emerald-600 font-semibold flex items-center gap-1">
                                    <CheckCircle2 className="h-3 w-3 inline" /> Ready for Import
                                  </span>
                                ) : (
                                  <div className="space-y-0.5">
                                    {row.errors.map((err, errIdx) => (
                                      <div key={errIdx} className="flex items-start gap-1">
                                        <AlertCircle className="h-3 w-3 text-rose-500 shrink-0 mt-0.5" />
                                        <span>{err}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="bg-slate-50 px-6 py-4 border-t flex flex-col sm:flex-row justify-between items-center gap-3 shrink-0">
              <div className="flex items-center gap-2">
                {importRows.some(r => !r.isValid) && (
                  <button
                    onClick={handleDownloadRejectedCSV}
                    className="flex items-center gap-1.5 px-3 py-1.5 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold rounded-lg transition-all"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download Rejected Log CSV</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeImportModal}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-200 hover:bg-slate-300 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importRows.filter(r => r.isValid).length === 0}
                  onClick={handleExecuteImport}
                  className="px-5 py-2 text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg flex items-center gap-1.5 transition-all shadow-sm"
                >
                  <CheckCircle2 className="h-4 w-4 text-white" />
                  <span>Confirm &amp; Import Valid Records ({importRows.filter(r => r.isValid).length})</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT EXECUTION SUMMARY MODAL */}
      {importSummaryOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-primary-custom text-white px-6 py-4 flex items-center justify-between border-b">
              <h3 className="font-extrabold text-sm tracking-wide uppercase">Bulk Import Completion</h3>
              <button onClick={() => setImportSummaryOpen(false)} className="text-white/80 hover:text-white rounded-full p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-center">
              <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-6 w-6" />
              </div>

              <h4 className="text-base font-extrabold text-slate-800">CSV Bulk Import Processed</h4>
              <p className="text-xs text-slate-500">
                The employee import process has finished executing against the Firestore database.
              </p>

              <div className="grid grid-cols-2 gap-3 py-2">
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                  <span className="text-[10px] font-bold text-emerald-600 uppercase block">Successfully Imported</span>
                  <span className="text-xl font-extrabold text-emerald-700">{importSuccessCount}</span>
                </div>
                <div className="p-3 bg-slate-100 border border-slate-200 rounded-lg">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Skipped / Failed</span>
                  <span className="text-xl font-extrabold text-slate-700">{importFailCount}</span>
                </div>
              </div>

              {importErrors.length > 0 && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-left space-y-1 max-h-36 overflow-y-auto">
                  <span className="text-[11px] font-bold text-rose-800 uppercase block">Failed / Skipped Record Errors:</span>
                  <ul className="text-[11px] text-rose-700 space-y-0.5 list-disc pl-4">
                    {importErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="text-[11px] text-slate-400 bg-slate-50 p-3 rounded-lg border text-left">
                <strong>Audit Record:</strong> All created employee profiles have been registered in Employee Master and logged to Central Audit Log under current session user ({currentUser?.email}).
              </p>
            </div>

            <div className="bg-slate-50 px-6 py-4 border-t flex justify-center">
              <button
                onClick={() => {
                  setImportSummaryOpen(false);
                  if (initialSubTab === "bulk_import" && onSubTabChange) {
                    onSubTabChange("directory");
                  }
                }}
                className="px-6 py-2 text-xs font-bold text-white bg-primary-custom hover:opacity-90 rounded-lg shadow-sm"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmDeleteEmp)}
        title="Confirm Employee Record Archive"
        message={
          confirmDeleteEmp ? (
            <>
              Are you sure you want to delete employee <strong>{confirmDeleteEmp.fullName}</strong> (<code>{confirmDeleteEmp.employeeId}</code>)? This will archive the record for audit compliance.
            </>
          ) : null
        }
        confirmText="Archive Record"
        variant="danger"
        onConfirm={executeDeleteEmployee}
        onCancel={() => setConfirmDeleteEmp(null)}
      />

      {reassignModalOpen && selectedEmployee && onReassignEmployeeId && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="bg-amber-700 text-white px-5 py-3.5 flex items-center justify-between">
              <h4 className="font-extrabold text-xs uppercase tracking-wider">Audited Employee ID Reassignment</h4>
              <button
                type="button"
                onClick={() => setReassignModalOpen(false)}
                className="text-white/80 hover:text-white rounded-full p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Reassigning official Employee ID for <strong>{selectedEmployee.fullName}</strong> (current ID:{" "}
                <code className="font-bold text-primary-custom">{selectedEmployee.employeeId}</code>) migrates linked records and writes a permanent audit log entry.
              </p>
              {reassignError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-semibold">
                  {reassignError}
                </div>
              )}
              <div className="space-y-1">
                <label className="block font-bold text-slate-700">New Official Employee ID <span className="text-rose-500">*</span></label>
                <input
                  type="text"
                  placeholder="e.g. ER/0029"
                  value={reassignNewId}
                  onChange={(e) => setReassignNewId(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg font-bold"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-bold text-slate-700">Administrative Reason (Audit Log) <span className="text-rose-500">*</span></label>
                <textarea
                  rows={2}
                  placeholder="Specify official HR memo / correction reason..."
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setReassignModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isReassigning}
                  onClick={async () => {
                    const cleanNew = reassignNewId.trim();
                    const cleanReason = reassignReason.trim();
                    if (!cleanNew) {
                      setReassignError("New Official Employee ID is required.");
                      return;
                    }
                    if (!isValidOfficialEmployeeId(cleanNew)) {
                      setReassignError("Invalid Employee ID format. Use letters, numbers, '/', '-', '_' or '.' without spaces.");
                      return;
                    }
                    const { duplicateId, docIdCollision } = findEmployeeIdCollision(cleanNew, employees, selectedEmployee.employeeId);
                    if (duplicateId || docIdCollision) {
                      setReassignError(`Employee ID "${cleanNew}" conflicts with an existing employee record.`);
                      return;
                    }
                    if (cleanReason.length < 5) {
                      setReassignError("Please enter a clear administrative reason (at least 5 characters).");
                      return;
                    }
                    setReassignError("");
                    setIsReassigning(true);
                    const res = await onReassignEmployeeId(selectedEmployee.employeeId, cleanNew, cleanReason);
                    setIsReassigning(false);
                    if (res.ok) {
                      showSuccess(`Employee ID reassigned from ${selectedEmployee.employeeId} to ${cleanNew}.`);
                      setEmployeeId(cleanNew);
                      setSelectedEmployee(prev => prev ? { ...prev, employeeId: cleanNew } : prev);
                      setReassignModalOpen(false);
                    } else {
                      setReassignError(res.error || "Could not reassign Employee ID.");
                    }
                  }}
                  className="px-4 py-1.5 text-xs font-extrabold text-white bg-amber-700 hover:bg-amber-800 rounded-lg disabled:opacity-50"
                >
                  {isReassigning ? "Updating..." : "Confirm Reassignment"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
