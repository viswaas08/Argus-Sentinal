import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  deleteDoc,
  query,
  setDoc,
  updateDoc,
  where,
  collectionGroup,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { getPermissionsForRole, type RolePermissions } from '../lib/permissions';
import type { HumanRole, Invitation, Organization } from '../types/tenant';
import { useAuth } from './AuthContext';

export interface WorkspaceMembership {
  org: Organization;
  role: HumanRole;
  assignedApplicationIds?: string[];
}

export interface CreateTeamOptions {
  name: string;
  description?: string;
  organizationName?: string;
}

interface TenantContextValue {
  workspaces: WorkspaceMembership[];
  activeWorkspace: WorkspaceMembership | null;
  pendingInvitations: Invitation[];
  permissions: RolePermissions;
  loading: boolean;
  error: string | null;
  switchWorkspace: (orgId: string) => void;
  ensurePersonalWorkspace: () => Promise<string>;
  createOrganization: (opts: string | CreateTeamOptions) => Promise<string>;
  deleteWorkspace: (orgId: string) => Promise<void>;
  acceptInvitation: (inv: Invitation) => Promise<void>;
  declineInvitation: (inv: Invitation) => Promise<void>;
  registerListener: (unsub: Unsubscribe) => void;
  refreshWorkspaces: () => Promise<void>;
}

const TenantContext = createContext<TenantContextValue | undefined>(undefined);

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth();
  const [workspaces, setWorkspaces] = useState<WorkspaceMembership[]>([]);
  const [pendingInvitations, setPendingInvitations] = useState<Invitation[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const listenersRef = useRef<Unsubscribe[]>([]);

  const clearAllListeners = useCallback(() => {
    for (const unsub of listenersRef.current) {
      try {
        unsub();
      } catch {
        // Ignore already-unsubscribed listener
      }
    }
    listenersRef.current = [];
  }, []);

  const registerListener = useCallback((unsub: Unsubscribe) => {
    listenersRef.current.push(unsub);
  }, []);

  const loadWorkspaces = useCallback(async () => {
    if (!user || !isFirebaseConfigured || !db) {
      clearAllListeners();
      setWorkspaces([]);
      setPendingInvitations([]);
      setActiveOrgId(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const list: WorkspaceMembership[] = [];
      const seen = new Set<string>();

      // Primary query across all organizations where user is an active member
      try {
        const memberQ = query(
          collectionGroup(db, 'members'),
          where('uid', '==', user.uid),
          where('status', '==', 'active')
        );
        const snap = await getDocs(memberQ);
        for (const memberDoc of snap.docs) {
          const data = memberDoc.data();
          if (seen.has(data.orgId)) continue;
          const orgSnap = await getDoc(doc(db, 'organizations', data.orgId));
          if (orgSnap.exists()) {
            seen.add(data.orgId);
            const assigned = Array.isArray(data.assignedApplicationIds)
              ? data.assignedApplicationIds.map(String)
              : [];
            list.push({
              org: orgSnap.data() as Organization,
              role: data.role as HumanRole,
              assignedApplicationIds: assigned,
            });
          }
        }
      } catch (err) {
        // Fallback if collectionGroup index is still building: check personal workspace directly
        const personalId = `personal_${user.uid}`;
        const pSnap = await getDoc(doc(db, 'organizations', personalId));
        if (pSnap.exists() && !seen.has(personalId)) {
          seen.add(personalId);
          list.push({ org: pSnap.data() as Organization, role: 'owner' });
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load workspaces.');
        }
      }

      // Load pending invitations addressed to user's email
      if (user.email) {
        try {
          const invQ = query(
            collectionGroup(db, 'invitations'),
            where('email', '==', user.email.toLowerCase()),
            where('status', '==', 'pending')
          );
          const invSnap = await getDocs(invQ);
          setPendingInvitations(invSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Invitation)));
        } catch {
          setPendingInvitations([]);
        }
      }

      const preferredType =
        typeof window !== 'undefined'
          ? window.sessionStorage.getItem('argus_preferred_workspace_type')
          : null;

      // If user explicitly chose Organization on login and doesn't have one yet, provision it now
      if (
        preferredType === 'organization' &&
        !list.some((w) => w.org.type === 'organization')
      ) {
        const now = new Date().toISOString();
        const orgId = `org_${user.uid}_${Date.now()}`;
        const ownerName = profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Team';
        const newOrg: Organization = {
          id: orgId,
          name: `${ownerName} Organization`,
          type: 'organization',
          ownerUid: user.uid,
          status: 'active',
          plan: 'spark',
          createdAt: now,
          usageLimits: { maxAgents: 25, metricIntervalSeconds: 15 },
        };
        await setDoc(doc(db, 'organizations', orgId), newOrg);
        await setDoc(doc(db, 'organizations', orgId, 'members', user.uid), {
          uid: user.uid,
          orgId,
          email: (user.email || '').toLowerCase(),
          displayName: ownerName,
          role: 'owner',
          assignedApplicationIds: [],
          status: 'active',
          joinedAt: now,
        });
        list.push({ org: newOrg, role: 'owner', assignedApplicationIds: [] });
      }

      setWorkspaces(list);
      const savedKey = `argus_active_workspace_${user.uid}`;
      const savedId = typeof window !== 'undefined' ? window.localStorage.getItem(savedKey) : null;
      if (preferredType && typeof window !== 'undefined') {
        window.sessionStorage.removeItem('argus_preferred_workspace_type');
      }

      setActiveOrgId((prev) => {
        if (preferredType === 'organization') {
          const orgMatch =
            list.find(
              (w) =>
                w.org.type === 'organization' && (w.role === 'owner' || w.role === 'admin')
            ) || list.find((w) => w.org.type === 'organization');
          if (orgMatch) {
            if (typeof window !== 'undefined') {
              window.localStorage.setItem(savedKey, orgMatch.org.id);
            }
            return orgMatch.org.id;
          }
        } else if (preferredType === 'individual') {
          const indivMatch = list.find((w) => w.org.type === 'individual');
          if (indivMatch) {
            if (typeof window !== 'undefined') {
              window.localStorage.setItem(savedKey, indivMatch.org.id);
            }
            return indivMatch.org.id;
          }
        }
        if (prev && list.some((w) => w.org.id === prev)) return prev;
        if (savedId && list.some((w) => w.org.id === savedId)) return savedId;
        return list.length > 0 ? list[0].org.id : null;
      });
    } finally {
      setLoading(false);
    }
  }, [user, clearAllListeners]);

  useEffect(() => {
    loadWorkspaces();
    return () => clearAllListeners();
  }, [loadWorkspaces, clearAllListeners]);

  const switchWorkspace = useCallback(
    (orgId: string) => {
      if (orgId === activeOrgId) return;
      clearAllListeners();
      setActiveOrgId(orgId);
      if (user && typeof window !== 'undefined') {
        window.localStorage.setItem(`argus_active_workspace_${user.uid}`, orgId);
      }
    },
    [activeOrgId, clearAllListeners, user]
  );

  const ensurePersonalWorkspace = useCallback(async () => {
    if (!user || !db) throw new Error('Must be signed in.');
    const orgId = `personal_${user.uid}`;
    const existing = await getDoc(doc(db, 'organizations', orgId));
    if (!existing.exists()) {
      const now = new Date().toISOString();
      const displayName = profile?.displayName || user.displayName || user.email?.split('@')[0] || 'My';
      await setDoc(doc(db, 'organizations', orgId), {
        id: orgId,
        name: `${displayName}'s Workspace`,
        type: 'individual',
        ownerUid: user.uid,
        status: 'active',
        plan: 'spark',
        createdAt: now,
        usageLimits: { maxAgents: 5, metricIntervalSeconds: 15 },
      });
      await setDoc(doc(db, 'organizations', orgId, 'members', user.uid), {
        uid: user.uid,
        orgId,
        email: user.email || '',
        displayName,
        role: 'owner',
        status: 'active',
        joinedAt: now,
      });
    }
    await loadWorkspaces();
    switchWorkspace(orgId);
    return orgId;
  }, [user, profile, loadWorkspaces, switchWorkspace]);

  const createOrganization = useCallback(
    async (opts: string | CreateTeamOptions) => {
      if (!user || !db) throw new Error('Must be signed in.');
      const normalized = typeof opts === 'string' ? { name: opts } : opts;
      const orgId = `org_${user.uid}_${Date.now()}`;
      const now = new Date().toISOString();

      await setDoc(doc(db, 'organizations', orgId), {
        id: orgId,
        name: normalized.name.trim(),
        description: normalized.description?.trim() || '',
        organizationName: normalized.organizationName?.trim() || '',
        type: 'organization',
        ownerUid: user.uid,
        status: 'active',
        plan: 'spark',
        createdAt: now,
        usageLimits: { maxAgents: 25, metricIntervalSeconds: 15 },
      });

      await setDoc(doc(db, 'organizations', orgId, 'members', user.uid), {
        uid: user.uid,
        orgId,
        email: user.email || '',
        displayName: profile?.displayName || user.displayName || user.email || 'Owner',
        role: 'owner',
        status: 'active',
        joinedAt: now,
      });

      await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
        orgId,
        actorUid: user.uid,
        actorRole: 'owner',
        action: 'organization.created',
        targetType: 'organization',
        targetId: orgId,
        details: { name: normalized.name.trim() },
        createdAt: now,
      });

      await loadWorkspaces();
      switchWorkspace(orgId);
      return orgId;
    },
    [user, profile, loadWorkspaces, switchWorkspace]
  );

  const deleteWorkspace = useCallback(
    async (orgId: string) => {
      if (!user || !db) throw new Error('Must be signed in.');
      await deleteDoc(doc(db, 'organizations', orgId));
      await loadWorkspaces();
    },
    [user, loadWorkspaces]
  );

  const acceptInvitation = useCallback(
    async (inv: Invitation) => {
      if (!user || !db) throw new Error('Must be signed in.');
      const now = new Date().toISOString();
      await setDoc(doc(db, 'organizations', inv.orgId, 'members', user.uid), {
        uid: user.uid,
        orgId: inv.orgId,
        email: (user.email || inv.email).toLowerCase(),
        displayName: profile?.displayName || user.displayName || inv.fullName,
        role: inv.role,
        assignedApplicationIds: Array.isArray(inv.assignedApplicationIds)
          ? inv.assignedApplicationIds
          : [],
        status: 'active',
        invitationId: inv.id,
        joinedAt: now,
      });
      await updateDoc(doc(db, 'organizations', inv.orgId, 'invitations', inv.id), {
        status: 'accepted',
        acceptedAt: now,
        acceptedByUid: user.uid,
      });
      await setDoc(doc(collection(db, 'organizations', inv.orgId, 'audit_logs')), {
        orgId: inv.orgId,
        actorUid: user.uid,
        actorRole: inv.role,
        action: 'member.invitation_accepted',
        targetType: 'member',
        targetId: user.uid,
        details: { invitationId: inv.id, role: inv.role },
        createdAt: now,
      });
      await loadWorkspaces();
      switchWorkspace(inv.orgId);
    },
    [user, profile, loadWorkspaces, switchWorkspace]
  );

  const declineInvitation = useCallback(
    async (inv: Invitation) => {
      if (!user || !db) throw new Error('Must be signed in.');
      await updateDoc(doc(db, 'organizations', inv.orgId, 'invitations', inv.id), {
        status: 'declined',
        declinedAt: new Date().toISOString(),
      });
      await loadWorkspaces();
    },
    [user, loadWorkspaces]
  );

  const activeWorkspace = workspaces.find((w) => w.org.id === activeOrgId) || null;
  const permissions = getPermissionsForRole(
    activeWorkspace?.role ?? null,
    activeWorkspace?.org.type ?? 'individual'
  );

  return (
    <TenantContext.Provider
      value={{
        workspaces,
        activeWorkspace,
        pendingInvitations,
        permissions,
        loading,
        error,
        switchWorkspace,
        ensurePersonalWorkspace,
        createOrganization,
        deleteWorkspace,
        acceptInvitation,
        declineInvitation,
        registerListener,
        refreshWorkspaces: loadWorkspaces,
      }}
    >
      {children}
    </TenantContext.Provider>
  );
}

export function useTenant() {
  const ctx = useContext(TenantContext);
  if (!ctx) throw new Error('useTenant must be used within TenantProvider');
  return ctx;
}
