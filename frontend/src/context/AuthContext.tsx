import React, { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { User, UserRole } from '../types';

interface AuthContextValue {
  user:            User | null;
  isAuthenticated: boolean;
  isLoading:       boolean;
  login:           (username: string, password: string) => Promise<void>;
  signup:          (username: string, password: string, role: UserRole) => Promise<void>;
  logout:          () => void;
  hasRole:         (...roles: UserRole[]) => boolean;
}

/** Sign-in succeeded but the account may not use the app (shown verbatim on the login screen). */
export class AccountError extends Error {}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user,      setUser]      = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
          const profile = snap.exists() ? ({ id: snap.id, ...snap.data() } as User) : null;
          if (profile && profile.is_active !== false) {
            setUser(profile);
          } else {
            setUser(null);
            signOut(auth);   // no profile / deactivated — don't leave a half-signed-in session
          }
        } catch {
          // Security rules refuse inactive or unknown accounts
          setUser(null);
          signOut(auth);
        }
      } else {
        setUser(null);
      }
      setIsLoading(false);
    });
    return unsub;
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const email = `${username.trim()}@iuiupark.app`.toLowerCase();
    const cred  = await signInWithEmailAndPassword(auth, email, password);
    let snap;
    try {
      snap = await getDoc(doc(db, 'users', cred.user.uid));
    } catch {
      await signOut(auth);
      throw new AccountError('This account is disabled or has no staff profile. Contact the administrator.');
    }
    if (!snap.exists() || snap.data().is_active === false) {
      await signOut(auth);
      throw new AccountError('This account is disabled or has no staff profile. Contact the administrator.');
    }
    setUser({ id: snap.id, ...snap.data() } as User);
  }, []);

  const signup = useCallback(async (username: string, password: string, role: UserRole) => {
    const email = `${username.trim()}@iuiupark.app`.toLowerCase();
    const cred  = await createUserWithEmailAndPassword(auth, email, password);
    const name = username.trim();
    const userData: Omit<User, 'id'> = {
      username: name, role, email,
      first_name: name, last_name: '', full_name: name, phone: '',
      is_active: true, date_joined: new Date().toISOString(),
    };
    await setDoc(doc(db, 'users', cred.user.uid), userData);
    setUser({ id: cred.user.uid, ...userData });
  }, []);

  const logout = useCallback(() => {
    signOut(auth);
    setUser(null);
  }, []);

  const hasRole = useCallback((...roles: UserRole[]) => {
    return user ? roles.includes(user.role) : false;
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: !!user, isLoading, login, signup, logout, hasRole }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
