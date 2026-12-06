import { initializeApp } from './assets/vendor/firebase-app.js';
import {
  getAuth, connectAuthEmulator, signInAnonymously, signInWithEmailAndPassword, signOut,
} from './assets/vendor/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDocFromServer, onSnapshot,
  query, where, runTransaction, serverTimestamp,
} from './assets/vendor/firebase-firestore.js';
import { roles } from './tokens.js';
import { firebaseConfig } from './firebase-config.js';

const local = ['localhost', '127.0.0.1'].includes(location.hostname)
  && new URLSearchParams(location.search).get('emulator') === '1';
const teacherPage = location.pathname.endsWith('/teacher.html');
const app = initializeApp(local
  ? { projectId: 'demo-policy2030', apiKey: 'demo-key', appId: 'demo-policy2030' }
  : firebaseConfig, teacherPage ? 'policy2030-teacher' : 'policy2030-student');
const db = getFirestore(app);
export const auth = getAuth(app);

if (local) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8089);
}

const sessions = collection(db, 'policy2030Sessions');
const sessionRef = code => doc(sessions, code);
const students = code => collection(sessionRef(code), 'students');
const studentRef = (code, uid) => doc(students(code), uid);
const slots = (code, team) => collection(sessionRef(code), 'teams', team, 'roles');
const slotRef = (code, team, role) => doc(slots(code, team), role);
const issue = message => new Error(message);

export const hasExtraSeat = team => team === '5' || team === '6';
const ministries = Object.keys(roles);

function randomRole(options) {
  const bytes = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / options.length) * options.length;
  do crypto.getRandomValues(bytes); while (bytes[0] >= limit);
  return options[bytes[0] % options.length];
}
export const login = (email, password) => signInWithEmailAndPassword(auth, email, password);
export const logout = () => signOut(auth);
export const isTeacher = async uid => (await getDocFromServer(doc(db, 'teachers', uid))).exists();

export async function joinClass(code, team, name) {
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  const ref = studentRef(code, user.uid);
  const record = await runTransaction(db, async transaction => {
    const session = await transaction.get(sessionRef(code));
    if (!session.exists()) throw issue('수업을 찾을 수 없습니다. 참여 코드를 확인해 주세요.');
    const existing = await transaction.get(ref);
    if (existing.exists()) return existing.data();
    const student = { team, name, role: null, tokens: [] };
    transaction.set(ref, { ...student, joinedAt: serverTimestamp() });
    return student;
  });
  return { uid: user.uid, record };
}

export function observeStudent(code, uid, handler, error) {
  return onSnapshot(studentRef(code, uid), { includeMetadataChanges: true }, handler, error);
}

export function observeSlots(code, team, handler, error) {
  return onSnapshot(slots(code, team), { includeMetadataChanges: true }, handler, error);
}

export async function drawRole(code, uid) {
  const ref = studentRef(code, uid);
  for (let attempt = 0; attempt < ministries.length + 1; attempt++) {
    let chosenSeat;
    try {
      return await runTransaction(db, async transaction => {
        chosenSeat = undefined;
        const current = await transaction.get(ref);
        if (!current.exists()) throw issue('참여 정보가 초기화되었습니다. 다시 입장해 주세요.');
        const student = current.data();
        if (student.role) return { role: student.role };
        const available = [];
        for (const role of ministries) {
          const position = slotRef(code, student.team, role);
          if (!(await transaction.get(position)).exists()) available.push({ role, position });
        }
        if (available.length) {
          const { role, position } = randomRole(available);
          chosenSeat = position;
          transaction.update(ref, { role });
          transaction.set(position, { uid });
          return { role };
        }
        if (!hasExtraSeat(student.team)) throw issue('팀의 역할 배정이 모두 끝났습니다. 교사에게 문의하세요.');
        const extra = slotRef(code, student.team, 'extra');
        if ((await transaction.get(extra)).exists()) throw issue('팀의 역할 배정이 모두 끝났습니다. 교사에게 문의하세요.');
        const role = randomRole(ministries);
        chosenSeat = extra;
        transaction.update(ref, { role, extraSeat: true });
        transaction.set(extra, { uid });
        return { role, extraSeat: true };
      });
    } catch (error) {
      // The rules can reject an occupied seat before Firestore reports a transaction conflict.
      if (error.code !== 'permission-denied' || !chosenSeat ||
          !(await getDocFromServer(chosenSeat)).exists()) throw error;
    }
  }
  throw issue('팀의 역할 배정이 바뀌었습니다. 다시 뽑아 주세요.');
}

export async function confirmTokens(code, uid, role, tokens) {
  const ref = studentRef(code, uid);
  return runTransaction(db, async transaction => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().role !== role) {
      throw issue('참여 정보가 변경되었습니다. 화면을 확인해 주세요.');
    }
    if (current.data().tokens.length) return { tokens: current.data().tokens };
    transaction.update(ref, { tokens });
    return { tokens };
  });
}

export async function createSession(uid) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(5)),
      byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    try {
      // The rules permit creation only. Writing to an existing code cannot overwrite it.
      await runTransaction(db, async transaction => {
        transaction.set(sessionRef(code), { ownerId: uid, createdAt: serverTimestamp() });
      });
      return code;
    } catch (error) {
      if (error.code !== 'permission-denied' || attempt === 4) throw error;
    }
  }
}

export function observeSessions(uid, handler, error) {
  return onSnapshot(query(sessions, where('ownerId', '==', uid)), handler, error);
}

export function observeRoster(code, handler, error) {
  return onSnapshot(students(code), { includeMetadataChanges: true }, handler, error);
}

export function resetStudent(code, uid, joinedAt) {
  const ref = studentRef(code, uid);
  return runTransaction(db, async transaction => {
    const current = await transaction.get(ref);
    if (!current.exists()) return;
    const student = current.data();
    if (!student.joinedAt?.isEqual(joinedAt)) {
      throw issue('학생이 이미 다시 입장했습니다. 최신 참여 현황을 확인해 주세요.');
    }
    if (student.role) {
      const slot = slotRef(code, student.team, student.extraSeat ? 'extra' : student.role);
      const occupied = await transaction.get(slot);
      if (occupied.exists()) {
        if (occupied.data().uid !== uid) throw issue('역할 정보가 일치하지 않습니다.');
        transaction.delete(slot);
      }
    }
    transaction.delete(ref);
  });
}

export function errorMessage(error) {
  if (error.code === 'permission-denied') return '접근 권한이 없습니다. 참여 코드 또는 교사 권한을 확인해 주세요.';
  if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(error.code)) {
    return '이메일 또는 비밀번호를 확인해 주세요.';
  }
  if (error.code === 'auth/operation-not-allowed') return '현재 이 로그인 방식이 설정되어 있지 않습니다. 교사에게 문의하세요.';
  if (error.code && error.code !== 'failed-precondition') {
    return '서버에 연결하거나 저장하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.';
  }
  return error.code ? '서버 연결 또는 Firebase 설정을 확인해 주세요.' : error.message;
}
