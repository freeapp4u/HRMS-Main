/**
 * Ethio-Re HRMS — Firestore Security Rules Verification Suite (All 14 Scenarios)
 *
 * Run against the Firebase Local Emulator Suite (requires Java 11+ & firebase-tools):
 *   npx firebase emulators:exec --only firestore "npx tsx tests/firestore.rules.test.ts"
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Dynamic import type note: install @firebase/rules-unit-testing only in local emulator environments
// if running live against Firestore Emulator on 127.0.0.1:8080.
async function runEmulatorTests() {
  let testingLib: any;
  try {
    // @ts-ignore - optional local emulator dependency
    testingLib = await import("@firebase/rules-unit-testing");
  } catch {
    console.error(
      "Missing @firebase/rules-unit-testing. Install it locally and run inside Firebase Emulator:\n" +
        "  npm i -D @firebase/rules-unit-testing\n" +
        "  npx firebase emulators:exec --only firestore \"npx tsx tests/firestore.rules.test.ts\""
    );
    process.exit(1);
  }

  const { initializeTestEnvironment, assertFails, assertSucceeds } = testingLib;
  const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where } = await import(
    "firebase/firestore"
  );

  const rules = fs.readFileSync(path.resolve("firestore.rules"), "utf8");
  const testEnv = await initializeTestEnvironment({
    projectId: "ethiopian-re-hrms-test",
    firestore: { rules },
  });

  const baseHRRequest = {
    id: "REQ_001",
    employeeId: "EMP001",
    employeeName: "Abebe Bikila",
    requestType: "general_hr",
    subject: "Verification Letter",
    description: "Need employment verification letter for bank.",
    status: "Pending",
    submittedDate: "2026-09-10 09:00:00",
    updatedDate: "2026-09-10 09:00:00",
  };

  const baseSalaryAdjustment = {
    id: "SALADJ_001",
    requestRefNo: "SA-2026-00001",
    employeeId: "EMP001",
    employeeName: "Abebe Bikila",
    adjustmentType: "Merit Increase",
    currentBasicSalary: 20000,
    proposedBasicSalary: 25000,
    effectiveDate: "2026-09-01",
    reason: "Annual merit performance recognition.",
    status: "Pending Approval",
    applicationStatus: "Not Applicable",
    requestedBy: "hr@ethiopianre.com",
    requestedDate: "2026-09-01 08:30:00",
    updatedBy: "hr@ethiopianre.com",
    updatedDate: "2026-09-01 08:30:00",
  };

  try {
    await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "users", "admin_uid"), {
        id: "admin_uid",
        fullName: "System Admin",
        email: "contactesfaye@gmail.com",
        role: "Administrator",
        status: "Active",
      });
      await setDoc(doc(db, "users", "hr_uid"), {
        id: "hr_uid",
        fullName: "HR Officer",
        email: "hr@ethiopianre.com",
        role: "HR Officer",
        status: "Active",
      });
      await setDoc(doc(db, "users", "dept_uid"), {
        id: "dept_uid",
        fullName: "Department Head",
        email: "depthead@ethiopianre.com",
        role: "Department Head",
        status: "Active",
      });
      await setDoc(doc(db, "users", "acct_uid"), {
        id: "acct_uid",
        fullName: "Finance Accountant",
        email: "accountant@ethiopianre.com",
        role: "Accountant",
        status: "Active",
      });
      await setDoc(doc(db, "users", "auditor_uid"), {
        id: "auditor_uid",
        fullName: "Internal Auditor",
        email: "auditor@ethiopianre.com",
        role: "Auditor",
        status: "Active",
      });
      await setDoc(doc(db, "users", "emp1_uid"), {
        id: "emp1_uid",
        fullName: "Abebe Bikila",
        email: "emp1@ethiopianre.com",
        role: "Employee",
        employeeId: "EMP001",
        status: "Active",
      });
      await setDoc(doc(db, "users", "emp2_uid"), {
        id: "emp2_uid",
        fullName: "Kebede Mulu",
        email: "emp2@ethiopianre.com",
        role: "Employee",
        employeeId: "EMP002",
        status: "Active",
      });
      await setDoc(doc(db, "employees", "EMP001"), {
        employeeId: "EMP001",
        fullName: "Abebe Bikila",
        email: "emp1@ethiopianre.com",
        status: "Active",
      });
      await setDoc(doc(db, "employees", "EMP002"), {
        employeeId: "EMP002",
        fullName: "Kebede Mulu",
        email: "emp2@ethiopianre.com",
        status: "Active",
      });
      await setDoc(doc(db, "payslips", "PS001"), {
        id: "PS001",
        employeeId: "EMP001",
        recipientEmail: "emp1@ethiopianre.com",
        netSalary: 18000,
      });
      await setDoc(doc(db, "payslips", "PS002"), {
        id: "PS002",
        employeeId: "EMP002",
        recipientEmail: "emp2@ethiopianre.com",
        netSalary: 22000,
      });
      await setDoc(doc(db, "attendance", "ATT001"), {
        id: "ATT001",
        employeeId: "EMP001",
        date: "2026-09-01",
        status: "Present",
      });
      await setDoc(doc(db, "attendance", "ATT002"), {
        id: "ATT002",
        employeeId: "EMP002",
        date: "2026-09-01",
        status: "Present",
      });
      await setDoc(doc(db, "leaves", "LV001"), {
        id: "LV001",
        employeeId: "EMP001",
        status: "Active",
      });
      await setDoc(doc(db, "leaves", "LV002"), {
        id: "LV002",
        employeeId: "EMP002",
        status: "Active",
      });
      await setDoc(doc(db, "medical_expenses", "MED001"), {
        id: "MED001",
        employeeId: "EMP001",
        amountETB: 1200,
        status: "Paid",
      });
      await setDoc(doc(db, "medical_expenses", "MED002"), {
        id: "MED002",
        employeeId: "EMP002",
        amountETB: 2500,
        status: "Paid",
      });
      await setDoc(doc(db, "drive_associations", "ASSOC_001"), {
        id: "ASSOC_001",
        fileId: "documents/emp1.pdf",
        fileName: "contract.pdf",
        webViewLink: "https://storage.googleapis.com/example/emp1.pdf",
        targetType: "Employee",
        targetId: "EMP001",
        associatedBy: "hr@ethiopianre.com",
        associatedDate: "9/1/2026",
      });
      await setDoc(doc(db, "notifications", "ANN_001"), {
        id: "ANN_001",
        title: "Holiday Notice",
        message: "Office closed for Enkutatash.",
        category: "announcement",
        createdDate: "2026-09-01 09:00:00",
        createdBy: "hr@ethiopianre.com",
      });
      await setDoc(doc(db, "salary_adjustments", "SALADJ_001"), baseSalaryAdjustment);
      await setDoc(doc(db, "salary_adjustments", "SALADJ_APPROVED_001"), {
        ...baseSalaryAdjustment,
        id: "SALADJ_APPROVED_001",
        status: "Approved",
        applicationStatus: "Applied",
      });
      await setDoc(doc(db, "user_invites", "newacct@ethiopianre.com"), {
        email: "newacct@ethiopianre.com",
        role: "Accountant",
        status: "Active",
      });
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const unverifiedEmpDb = testEnv
      .authenticatedContext("emp1_uid", { email: "emp1@ethiopianre.com", email_verified: false })
      .firestore();
    const adminDb = testEnv
      .authenticatedContext("admin_uid", { email: "contactesfaye@gmail.com", email_verified: true })
      .firestore();
    const hrDb = testEnv
      .authenticatedContext("hr_uid", { email: "hr@ethiopianre.com", email_verified: true })
      .firestore();
    const deptHeadDb = testEnv
      .authenticatedContext("dept_uid", { email: "depthead@ethiopianre.com", email_verified: true })
      .firestore();
    const acctDb = testEnv
      .authenticatedContext("acct_uid", { email: "accountant@ethiopianre.com", email_verified: true })
      .firestore();
    const auditorDb = testEnv
      .authenticatedContext("auditor_uid", { email: "auditor@ethiopianre.com", email_verified: true })
      .firestore();
    const emp1Db = testEnv
      .authenticatedContext("emp1_uid", { email: "emp1@ethiopianre.com", email_verified: true })
      .firestore();

    // 1. Unauthenticated read/write -> PERMISSION_DENIED
    await assertFails(getDoc(doc(unauthDb, "employees", "EMP001")));
    await assertFails(setDoc(doc(unauthDb, "roles", "Fake"), { id: "Fake" }));

    // 2. Authenticated unverified user -> PERMISSION_DENIED
    await assertFails(getDoc(doc(unverifiedEmpDb, "employees", "EMP001")));
    await assertFails(getDoc(doc(unverifiedEmpDb, "payslips", "PS001")));

    // 3. Administrator full management -> ALLOW
    await assertSucceeds(setDoc(doc(adminDb, "config", "company_config"), { id: "company_config" }));
    await assertSucceeds(
      setDoc(doc(adminDb, "roles", "Department_Head"), { id: "Department_Head", name: "Department Head", status: "Active" })
    );

    // 4. HR Officer workflow -> ALLOW; modifying roles/config -> PERMISSION_DENIED
    await assertSucceeds(getDoc(doc(hrDb, "employees", "EMP001")));
    await assertSucceeds(
      setDoc(doc(hrDb, "drive_associations", "ASSOC_002"), {
        id: "ASSOC_002",
        fileId: "documents/emp2.pdf",
        fileName: "letter.pdf",
        webViewLink: "https://storage.googleapis.com/example/emp2.pdf",
        targetType: "Employee",
        targetId: "EMP002",
        associatedBy: "hr@ethiopianre.com",
        associatedDate: "9/2/2026",
      })
    );
    await assertFails(setDoc(doc(hrDb, "roles", "Employee"), { id: "Employee" }));
    await assertFails(setDoc(doc(hrDb, "config", "company_config"), { id: "company_config" }));

    // 5. Employee EMP001 reading & submitting own ESS records -> ALLOW
    await assertSucceeds(getDoc(doc(emp1Db, "employees", "EMP001")));
    await assertSucceeds(getDoc(doc(emp1Db, "attendance", "ATT001")));
    await assertSucceeds(getDoc(doc(emp1Db, "leaves", "LV001")));
    await assertSucceeds(getDoc(doc(emp1Db, "medical_expenses", "MED001")));
    await assertSucceeds(getDoc(doc(emp1Db, "payslips", "PS001")));
    await assertSucceeds(getDoc(doc(emp1Db, "salary_adjustments", "SALADJ_APPROVED_001")));
    await assertSucceeds(
      getDocs(query(collection(emp1Db, "drive_associations"), where("targetType", "==", "Employee"), where("targetId", "==", "EMP001")))
    );
    await assertSucceeds(setDoc(doc(emp1Db, "hr_requests", "REQ_001"), baseHRRequest));
    await assertSucceeds(
      setDoc(doc(emp1Db, "family_members", "FAM_OWN_001"), {
        id: "FAM_OWN_001",
        employeeId: "EMP001",
        employeeEmail: "emp1@ethiopianre.com",
        ownerUid: "emp1_uid",
        fullName: "Tigist Abebe",
        relationship: "Spouse",
        gender: "Female",
        dob: "1993-04-12",
        medicalEligibility: true,
        status: "Active",
        createdDate: "2026-09-01 10:00:00",
        updatedDate: "2026-09-01 10:00:00",
      })
    );
    await assertSucceeds(
      setDoc(doc(emp1Db, "medical_expenses", "MED_OWN_001"), {
        id: "MED_OWN_001",
        employeeId: "EMP001",
        employeeEmail: "emp1@ethiopianre.com",
        ownerUid: "emp1_uid",
        employeeName: "Employee One",
        beneficiaryType: "Employee",
        beneficiaryName: "Employee One",
        relationship: "Self",
        medicalService: "Dental Consultation",
        facilityName: "Nordic Medical Centre",
        expenseDate: "2026-09-01",
        invoiceNumber: "INV-2026-01",
        amountETB: 1500,
        status: "Pending",
        recordedBy: "emp1@ethiopianre.com",
        createdDate: "2026-09-01 10:00:00",
        updatedDate: "2026-09-01 10:00:00",
      })
    );
    await assertSucceeds(
      updateDoc(doc(emp1Db, "medical_expenses", "MED_OWN_001"), {
        amountETB: 1650,
        updatedDate: "2026-09-01 10:05:00",
      })
    );

    // 6. Employee EMP001 reading EMP002 records -> PERMISSION_DENIED
    await assertFails(getDoc(doc(emp1Db, "employees", "EMP002")));
    await assertFails(getDoc(doc(emp1Db, "attendance", "ATT002")));
    await assertFails(getDoc(doc(emp1Db, "leaves", "LV002")));
    await assertFails(getDoc(doc(emp1Db, "medical_expenses", "MED002")));
    await assertFails(getDoc(doc(emp1Db, "payslips", "PS002")));
    await assertFails(getDoc(doc(emp1Db, "salary_adjustments", "SALADJ_001"))); // Pending, not Approved

    // 7. Employee EMP001 cross-employee medical writes, self-approval, deletion, payroll/employees -> PERMISSION_DENIED
    await assertFails(setDoc(doc(emp1Db, "payslips", "PS001"), { id: "PS001", employeeId: "EMP001", netSalary: 999999 }));
    await assertFails(setDoc(doc(emp1Db, "medical_expenses", "MED_FAKE"), { id: "MED_FAKE", employeeId: "EMP001", amountETB: 500 }));
    await assertFails(
      setDoc(doc(emp1Db, "medical_expenses", "MED_OTHER"), {
        id: "MED_OTHER",
        employeeId: "EMP002",
        ownerUid: "emp1_uid",
        employeeName: "Employee Two",
        beneficiaryType: "Employee",
        beneficiaryName: "Employee Two",
        relationship: "Self",
        medicalService: "Lab",
        facilityName: "Clinic",
        expenseDate: "2026-09-01",
        invoiceNumber: "INV-99",
        amountETB: 500,
        status: "Pending",
        recordedBy: "emp1@ethiopianre.com",
        createdDate: "2026-09-01 10:00:00",
        updatedDate: "2026-09-01 10:00:00",
      })
    );
    await assertFails(
      updateDoc(doc(emp1Db, "medical_expenses", "MED_OWN_001"), {
        status: "Approved",
        reviewedBy: "emp1@ethiopianre.com",
      })
    );
    await assertFails(deleteDoc(doc(emp1Db, "medical_expenses", "MED_OWN_001")));
    await assertFails(setDoc(doc(emp1Db, "salary_adjustments", "SALADJ_FAKE"), baseSalaryAdjustment));
    await assertFails(updateDoc(doc(emp1Db, "employees", "EMP001"), { position: "CEO" }));
    await assertFails(setDoc(doc(emp1Db, "notifications", "ANN_FAKE"), { id: "ANN_FAKE", category: "announcement" }));

    // 8. Employee EMP001 self-escalating /users/{uid} -> PERMISSION_DENIED
    await assertFails(updateDoc(doc(emp1Db, "users", "emp1_uid"), { role: "Administrator" }));
    await assertFails(updateDoc(doc(emp1Db, "users", "emp1_uid"), { employeeId: "EMP002" }));

    // 9. Accountant default least-privilege -> payroll/employees ALLOW; medical/leaves/drive_associations/adjustments DENY
    await assertSucceeds(getDoc(doc(acctDb, "payslips", "PS001")));
    await assertSucceeds(getDoc(doc(acctDb, "employees", "EMP001")));
    await assertFails(getDoc(doc(acctDb, "leaves", "LV001")));
    await assertFails(getDoc(doc(acctDb, "drive_associations", "ASSOC_001")));
    await assertFails(updateDoc(doc(acctDb, "salary_adjustments", "SALADJ_001"), { status: "Approved" }));

    // 10. Accountant dynamic grant & revoke via /role_permissions/Accountant
    await assertSucceeds(
      setDoc(doc(adminDb, "role_permissions", "Accountant"), {
        id: "Accountant",
        roleId: "Accountant",
        modulePermissions: {
          payroll: {
            enabled: true,
            actions: { view: true, create: false, edit: false, delete: false, approve: false, export: true, print: true, manage: false },
            submenus: { salary_adjustments: true, payslips: true },
            submenuActions: { salary_adjustments: { view: true, approve: true } },
          },
        },
        updatedBy: "contactesfaye@gmail.com",
        updatedAt: "2026-09-10",
      })
    );
    await assertSucceeds(getDoc(doc(acctDb, "salary_adjustments", "SALADJ_001")));
    // Non-admin HR Officer cannot self-approve their own submitted request
    await assertFails(
      updateDoc(doc(hrDb, "salary_adjustments", "SALADJ_001"), {
        status: "Approved",
        applicationStatus: "Applied",
      })
    );
    // Revoke Accountant permission
    await assertSucceeds(deleteDoc(doc(adminDb, "role_permissions", "Accountant")));
    await assertFails(getDoc(doc(acctDb, "salary_adjustments", "SALADJ_001")));

    // 11. Accountant writing /role_permissions or /roles -> PERMISSION_DENIED
    await assertFails(setDoc(doc(acctDb, "role_permissions", "Accountant"), { id: "Accountant" }));
    await assertFails(setDoc(doc(acctDb, "roles", "Accountant"), { id: "Accountant" }));

    // 12. Auditor read-only -> reads ALLOW, writes PERMISSION_DENIED
    await assertSucceeds(getDoc(doc(auditorDb, "employees", "EMP001")));
    await assertFails(updateDoc(doc(auditorDb, "employees", "EMP001"), { status: "Inactive" }));

    // 13. Department Head normalized role ID -> leaves ALLOW, roles/salary_adjustments DENY
    await assertSucceeds(getDoc(doc(deptHeadDb, "leaves", "LV001")));
    await assertFails(getDoc(doc(deptHeadDb, "salary_adjustments", "SALADJ_001")));

    // 14. Pre-provisioned user_invites/{email} role claiming on verified login
    const invitedAcctDb = testEnv
      .authenticatedContext("invited_acct_uid", { email: "newacct@ethiopianre.com", email_verified: true })
      .firestore();
    await assertSucceeds(
      setDoc(doc(invitedAcctDb, "users", "invited_acct_uid"), {
        id: "invited_acct_uid",
        fullName: "New Accountant",
        email: "newacct@ethiopianre.com",
        role: "Accountant",
        status: "Active",
      })
    );
    await assertFails(
      setDoc(doc(invitedAcctDb, "users", "invited_acct_uid_2"), {
        id: "invited_acct_uid_2",
        fullName: "Fake Admin",
        email: "newacct@ethiopianre.com",
        role: "Administrator",
        status: "Active",
      })
    );

    console.log("PASS: All 14 Firestore Security Rules emulator verification scenarios succeeded.");
  } finally {
    await testEnv.cleanup();
  }
}

runEmulatorTests().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
