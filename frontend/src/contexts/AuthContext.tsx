import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  updateProfile,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../lib/firebase';
import type { UserProfile, WorkspaceType } from '../types/tenant';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  isPlatformAdmin: boolean;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (plan?: WorkspaceType, orgName?: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    displayName: string,
    plan: WorkspaceType,
    orgName?: string
  ) => Promise<void>;
  updateUserProfile: (displayName: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth || !db) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser) {
        setProfile(null);
        setIsPlatformAdmin(false);
        setLoading(false);
        return;
      }

      try {
        const userSnap = await getDoc(doc(db!, 'users', firebaseUser.uid));
        if (userSnap.exists()) {
          setProfile(userSnap.data() as UserProfile);
        } else {
          const fallbackProfile: UserProfile = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Operator',
            status: 'active',
            plan: 'individual',
            createdAt: new Date().toISOString(),
          };
          setProfile(fallbackProfile);
        }

        const tokenResult = await firebaseUser.getIdTokenResult();
        if (tokenResult.claims.platformAdmin === true) {
          setIsPlatformAdmin(true);
        } else {
          const adminSnap = await getDoc(doc(db!, 'platform_admins', firebaseUser.uid));
          setIsPlatformAdmin(adminSnap.exists() && adminSnap.data()?.active === true);
        }
      } catch {
        setIsPlatformAdmin(false);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const provisionUserAndWorkspace = async (
    firebaseUser: User,
    displayName: string,
    plan: WorkspaceType,
    orgName?: string
  ) => {
    if (!db) throw new Error('Firestore is not configured.');
    const now = new Date().toISOString();
    const uid = firebaseUser.uid;
    const email = firebaseUser.email || '';

    const newProfile: UserProfile = {
      uid,
      email,
      displayName,
      status: 'active',
      plan,
      createdAt: now,
      lastLoginAt: now,
    };
    await setDoc(doc(db, 'users', uid), newProfile);

    const orgId = plan === 'individual' ? `personal_${uid}` : `org_${uid}_${Date.now()}`;
    const workspaceName =
      plan === 'individual' ? `${displayName}'s Workspace` : orgName?.trim() || `${displayName} Team`;

    await setDoc(doc(db, 'organizations', orgId), {
      id: orgId,
      name: workspaceName,
      type: plan,
      ownerUid: uid,
      status: 'active',
      plan: 'spark',
      createdAt: now,
      usageLimits: {
        maxAgents: plan === 'individual' ? 5 : 25,
        metricIntervalSeconds: 15,
      },
    });

    await setDoc(doc(db, 'organizations', orgId, 'members', uid), {
      uid,
      orgId,
      email,
      displayName,
      role: plan === 'individual' ? 'owner' : 'admin',
      status: 'active',
      joinedAt: now,
    });

    setProfile(newProfile);
  };

  const signIn = async (email: string, password: string) => {
    if (!auth) throw new Error('Firebase Auth is not configured.');
    await signInWithEmailAndPassword(auth, email, password);
  };

  const signInWithGoogle = async (plan: WorkspaceType = 'individual', orgName?: string) => {
    if (!auth || !db) throw new Error('Firebase is not configured.');
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    const existing = await getDoc(doc(db, 'users', cred.user.uid));
    if (!existing.exists()) {
      const name = cred.user.displayName || cred.user.email?.split('@')[0] || 'Operator';
      await provisionUserAndWorkspace(cred.user, name, plan, orgName);
    }
  };

  const register = async (
    email: string,
    password: string,
    displayName: string,
    plan: WorkspaceType,
    orgName?: string
  ) => {
    if (!auth || !db) throw new Error('Firebase is not configured.');
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName });
    await provisionUserAndWorkspace(cred.user, displayName, plan, orgName);
  };

  const updateUserProfile = async (displayName: string) => {
    if (!auth?.currentUser || !db) throw new Error('Not signed in.');
    const trimmed = displayName.trim();
    if (!trimmed) throw new Error('Display name cannot be empty.');
    await updateProfile(auth.currentUser, { displayName: trimmed });
    await setDoc(
      doc(db, 'users', auth.currentUser.uid),
      {
        uid: auth.currentUser.uid,
        email: auth.currentUser.email || '',
        displayName: trimmed,
        status: profile?.status || 'active',
        plan: profile?.plan || 'individual',
        createdAt: profile?.createdAt || new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      },
      { merge: true }
    );
    await updateDoc(doc(db, 'users', auth.currentUser.uid), { displayName: trimmed });
    setProfile((prev) => (prev ? { ...prev, displayName: trimmed } : prev));
  };

  const signOut = async () => {
    if (!auth) return;
    await firebaseSignOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        isPlatformAdmin,
        loading,
        signIn,
        signInWithGoogle,
        register,
        updateUserProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
