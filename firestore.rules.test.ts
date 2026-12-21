/**
 * Security Rules Verification Test Matrix (Spec-Backed)
 * Documents the expected allow/deny outcomes for all RBAC roles and Dirty Dozen payloads
 * against /firestore.rules.
 */

export interface SecurityRuleTestCase {
  id: string;
  actor: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  expected: 'ALLOW' | 'DENY';
  invariant: string;
}

export const FIRESTORE_RULES_TEST_MATRIX: SecurityRuleTestCase[] = [
  {
    id: 'T01_UNAUTH_DENY',
    actor: 'unauthenticated',
    operation: 'get',
    path: '/companies/comp_1',
    expected: 'DENY',
    invariant: 'Default deny for unauthenticated callers',
  },
  {
    id: 'T02_OWNER_CREATE_COMPANY',
    actor: 'auth(uid=u1)',
    operation: 'create',
    path: '/companies/comp_1',
    expected: 'ALLOW',
    invariant: 'Owner can create a new company with ownerUid == uid and atomic admin profile',
  },
  {
    id: 'T03_CROSS_TENANT_READ_DENY',
    actor: 'auth(uid=adminA, company=comp_A)',
    operation: 'list',
    path: '/companies/comp_B/timeEntries',
    expected: 'DENY',
    invariant: 'Strict multi-tenant isolation',
  },
  {
    id: 'T04_EMPLOYEE_SELF_PROMOTE_DENY',
    actor: 'auth(uid=emp1, role=employee, company=comp_A)',
    operation: 'update',
    path: '/companies/comp_A/users/emp1',
    expected: 'DENY',
    invariant: 'Employee cannot modify role, status, permissions, or payRate',
  },
  {
    id: 'T05_EMPLOYEE_SAFE_PROFILE_UPDATE_ALLOW',
    actor: 'auth(uid=emp1, role=employee, company=comp_A)',
    operation: 'update',
    path: '/companies/comp_A/users/emp1',
    expected: 'ALLOW',
    invariant: 'Employee may update own fullName, firstName, lastName, mobilePhone, timezone, lastLoginAt',
  },
  {
    id: 'T06_EMPLOYEE_PEER_READ_DENY',
    actor: 'auth(uid=emp1, role=employee, company=comp_A)',
    operation: 'get',
    path: '/companies/comp_A/users/emp2',
    expected: 'DENY',
    invariant: 'Employee cannot read peer profiles',
  },
  {
    id: 'T07_EMPLOYEE_FORGE_MGR_APPROVAL_DENY',
    actor: 'auth(uid=emp1, role=employee, company=comp_A)',
    operation: 'update',
    path: '/companies/comp_A/timeEntries/e1',
    expected: 'DENY',
    invariant: 'Employee cannot set approvedByManager=true',
  },
  {
    id: 'T08_DISABLED_USER_DENY',
    actor: 'auth(uid=disabled1, status=disabled, company=comp_A)',
    operation: 'get',
    path: '/companies/comp_A/timeEntries/e1',
    expected: 'DENY',
    invariant: 'Disabled/archived users lose access immediately',
  },
  {
    id: 'T09_MANAGER_ADMIN_ESCALATION_DENY',
    actor: 'auth(uid=mgr1, role=manager, company=comp_A)',
    operation: 'update',
    path: '/companies/comp_A/users/emp1',
    expected: 'DENY',
    invariant: 'Manager cannot assign role=admin or modify existing admin accounts',
  },
  {
    id: 'T10_AUDIT_LOG_IMMUTABLE_DENY',
    actor: 'auth(uid=adminA, role=admin, company=comp_A)',
    operation: 'delete',
    path: '/companies/comp_A/auditLog/ev1',
    expected: 'DENY',
    invariant: 'Audit log is strictly append-only (no update/delete)',
  },
  {
    id: 'T11_PASSWORD_FIELD_FORBIDDEN_DENY',
    actor: 'auth(uid=adminA, role=admin, company=comp_A)',
    operation: 'create',
    path: '/companies/comp_A/users/u_bad',
    expected: 'DENY',
    invariant: 'No password, passwordHash, resetToken, or sessionToken fields allowed in Firestore',
  },
  {
    id: 'T12_INVITE_CLAIM_EXACT_ROLE_ALLOW',
    actor: 'auth(uid=newUser, email=invited@example.com)',
    operation: 'create',
    path: '/companies/comp_A/users/newUser',
    expected: 'ALLOW',
    invariant: 'Invited user may create own active profile matching their pending invitation role',
  },
];
