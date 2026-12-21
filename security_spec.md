# Time Sheet Manager — Firestore Security Specification

## Core Security Invariants
1. **Default Deny**: All unmatched paths are strictly denied (`allow read, write: if false`).
2. **Zero Credential Persistence**: No document in Firestore may contain `password`, `passwordHash`, `resetToken`, or `sessionToken` fields.
3. **Strict Multi-Tenant Isolation**: Every business record lives under `/companies/{companyId}/...` and carries `companyId == companyId`. No user from Company A may read, list, create, update, or delete any document in Company B.
4. **Active Membership Gate**: All company access requires an existing member profile at `/companies/{companyId}/users/{request.auth.uid}` with `status == 'active'` and `archived != true` (except initial atomic company creation by owner, or atomic invite claim by matching invited email). Disabled, archived, or removed accounts lose access immediately on the next request.
5. **Role-Based Access Control (RBAC)**:
   - **Employees (`role == 'employee'`)**:
     - May read their own profile (`/companies/{companyId}/users/{uid}`) and update only safe self-fields (`fullName`, `firstName`, `lastName`, `mobilePhone`, `timezone`, `email`, `lastLoginAt`, `updatedAt`, `updatedBy`) — cannot alter `role`, `status`, `archived`, `companyId`, `permissions`, `payRate`, `rateType`.
     - May NOT read or list other employees' profiles or time entries.
     - May read/create/update only their own `timeEntries` (`userId == request.auth.uid`), and cannot self-approve as manager (`approvedByManager` must remain false/unchanged).
   - **Managers (`role == 'manager'`)**:
     - May read company members/departments/entries/approvals/notifications/auditLog.
     - May approve records only when `permissions.allowApproveRecords == true`.
     - May manage users only when `permissions.accessUsers == true`, and may NEVER create, promote, demote, disable, or delete an `admin` user or the company `ownerUid`.
   - **Admins (`role == 'admin'`)**:
     - Full CRUD within their own company only.
     - Owner (`companies/{companyId}.ownerUid`) cannot be demoted, disabled, archived, or deleted by another user.
6. **Immutable Audit Log**: `/companies/{companyId}/auditLog/{eventId}` is append-only (`allow update, delete: if false`), requires `actorUid == request.auth.uid`, and enforces `createdAt == request.time`.
7. **Invitation Claim Integrity**: An authenticated user whose `request.auth.token.email` matches a `pending` invitation may read that invitation and atomically claim it (setting `status: 'accepted'`, `acceptedByUid: request.auth.uid`) while creating their own `/companies/{companyId}/users/{uid}` with the exact `role` and `departmentId` specified in the invitation.
8. **Legacy Standalone Timesheet Preservation**: `/users/{userId}` and `/users/{userId}/timesheets/{timesheetId}` remain strictly owner-only.

## "Dirty Dozen" Attack Payloads (Must Be Blocked)
1. **Cross-Tenant Read**: Active Admin of Company A tries to `get` or `list` `/companies/compB/timeEntries`. -> **DENIED** (not an active member of `compB`).
2. **Privilege Escalation (Self-Promotion)**: Employee updates `/companies/compA/users/{ownUid}` setting `role: 'admin'` or `permissions.accessCompanySettings: true`. -> **DENIED** (immutable privilege fields for non-admins).
3. **Manager Promoting Self or Others to Admin**: Manager with `accessUsers: true` updates a user doc to `role: 'admin'` or edits an existing `admin`. -> **DENIED**.
4. **Disabled/Archived User Re-Access**: User whose profile was set to `status: 'disabled'` or `archived: true` attempts to read `timeEntries` or punch in. -> **DENIED** (`isActiveMember` requires `status == 'active' && archived != true`).
5. **Employee Reading Peer PII / Entries**: Employee tries to `get` `/companies/compA/users/{otherUid}` or `list` `/companies/compA/timeEntries` without `where('userId', '==', uid)`. -> **DENIED**.
6. **Employee Forging Manager Approval**: Employee updates their own `timeEntries/{id}` setting `approvedByManager: true`. -> **DENIED**.
7. **Audit Log Tampering**: Admin or Manager attempts to `update` or `delete` `/companies/compA/auditLog/{eventId}` or forge `actorUid`. -> **DENIED**.
8. **Plaintext Password Storage**: Client attempts to write a `password` or `passwordHash` key into `/companies/compA/users/{uid}` or `/companies/compA/invitations/{id}`. -> **DENIED**.
9. **Invite Hijacking / Role Escalation on Claim**: Invited `employee` tries to create `/companies/compA/users/{uid}` with `role: 'admin'` while claiming an `employee` invite. -> **DENIED** (`role == invite.role`).
10. **Owner Hijack / Deletion**: Secondary Admin tries to demote or delete `companies/{companyId}.ownerUid` or overwrite `ownerUid` to themselves without owner consent. -> **DENIED**.
11. **Path/Payload ID Mismatch**: User creates `/companies/compA/timeEntries/e1` with `companyId: 'compB'` or `id: 'e2'`. -> **DENIED**.
12. **Unauthenticated Access**: Unauthenticated caller tries to read `/companies/{companyId}`, `/pendingInvites/{id}`, or `/userCompanies/{uid}`. -> **DENIED**.
