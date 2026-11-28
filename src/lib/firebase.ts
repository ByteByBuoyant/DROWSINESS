import { initializeApp, getApps } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyCLcV1tarCC9y8owngDotsejdx-Hq_eFoA",
  authDomain: "drowsiness-alert-59e9e.firebaseapp.com",
  projectId: "drowsiness-alert-59e9e",
  storageBucket: "drowsiness-alert-59e9e.firebasestorage.app",
  messagingSenderId: "184522725703",
  appId: "1:184522725703:web:b15eed7a75785dcd811462",
  measurementId: "G-T4G64F1L8V",
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
