import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  collectionGroup,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { getPermissionsForRole, type RolePermissions } from '../lib/permissions';
import type { HumanRole, Organization } from '../types/tenant';
import { useAuth } from './AuthContext';

export interface WorkspaceMembership {
  org: Organization;
  role: HumanRole;
}

interface TenantContextValue {
  workspaces: WorkspaceMembership[];
  activeWorkspace: WorkspaceMembership | null;
  permissions: RolePermissions;
  loading: boolean;
  switchWorkspace: (orgId: string) => void;
  createOrganization: (name: string) => Promise<string>;
  registerListener: (unsub: Unsubscribe) => void;
  refreshWorkspaces: () => Promise<void>;
}

const TenantContext = createContext<TenantContextValue | undefined>(undefined);

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth();
  const [workspaces, setWorkspaces] = useState<WorkspaceMembership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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
      setActiveOrgId(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const memberQ = query(
        collectionGroup(db, 'members'),
        where('uid', '==', user.uid),
        where('status', '==', 'active')
      );
      const snap = await getDocs(memberQ);
      const list: WorkspaceMembership[] = [];

      for (const memberDoc of snap.docs) {
        const data = memberDoc.data();
        const orgSnap = await getDoc(doc(db, 'organizations', data.orgId));
        if (orgSnap.exists()) {
          list.push({
            org: orgSnap.data() as Organization,
            role: data.role as HumanRole,
          });
        }
      }

      setWorkspaces(list);
      setActiveOrgId((prev) => {
        if (prev && list.some((w) => w.org.id === prev)) return prev;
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
    },
    [activeOrgId, clearAllListeners]
  );

  const createOrganization = useCallback(
    async (name: string) => {
      if (!user || !db) throw new Error('Must be signed in.');
      const orgId = `org_${user.uid}_${Date.now()}`;
      const now = new Date().toISOString();

      await setDoc(doc(db, 'organizations', orgId), {
        id: orgId,
        name: name.trim(),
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
        displayName: profile?.displayName || user.email || 'Admin',
        role: 'admin',
        status: 'active',
        joinedAt: now,
      });

      await setDoc(doc(collection(db, 'organizations', orgId, 'audit_logs')), {
        orgId,
        actorUid: user.uid,
        actorRole: 'admin',
        action: 'organization.created',
        targetType: 'organization',
        targetId: orgId,
        details: { name: name.trim() },
        createdAt: now,
      });

      await loadWorkspaces();
      switchWorkspace(orgId);
      return orgId;
    },
    [user, profile, loadWorkspaces, switchWorkspace]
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
        permissions,
        loading,
        switchWorkspace,
        createOrganization,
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
