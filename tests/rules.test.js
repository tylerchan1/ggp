import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, runTransaction,
  serverTimestamp, setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';

const anonymous = { firebase: { sign_in_provider: 'anonymous' } };
const password = { firebase: { sign_in_provider: 'password' } };
const code = 'AABBCCDDEE';
const otherCode = 'ABCDEF1234';
const session = (db, sessionCode = code) => doc(db, 'policy2030Sessions', sessionCode);
const student = (db, uid, sessionCode = code) => doc(session(db, sessionCode), 'students', uid);
const slot = (db, team, role, sessionCode = code) => doc(session(db, sessionCode), 'teams', team, 'roles', role);
const member = (name, team) => ({ name, team, role: null, tokens: [], joinedAt: serverTimestamp() });

function claim(db, uid, team, role, sessionCode = code) {
  return runTransaction(db, async transaction => {
    const ref = student(db, uid, sessionCode);
    const position = slot(db, team, role, sessionCode);
    const [record, occupied] = await Promise.all([transaction.get(ref), transaction.get(position)]);
    if (!record.exists() || record.data().role || occupied.exists()) throw new Error('Role unavailable');
    transaction.update(ref, { role });
    transaction.set(position, { uid });
  });
}

test('Firestore enforces exclusive claims, session isolation, token validity and atomic resets', async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Start the Firestore emulator before running tests.');
  const environment = await initializeTestEnvironment({
    projectId: 'demo-policy2030',
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
  try {
    await environment.clearFirestore();
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'teachers', 'teacher'), {});
      await setDoc(doc(context.firestore(), 'teachers', 'otherTeacher'), {});
    });
    const user = (uid, provider = anonymous) => environment.authenticatedContext(uid, provider).firestore();
    const teacher = user('teacher', password);
    const otherTeacher = user('otherTeacher', password);
    const outsider = user('outsider', password);
    const unauthenticated = environment.unauthenticatedContext().firestore();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(uid => user(uid));
    await assertFails(getDoc(session(unauthenticated)));
    await assertFails(setDoc(session(outsider), { ownerId: 'outsider', createdAt: serverTimestamp() }));
    await assertSucceeds(setDoc(session(teacher), { ownerId: 'teacher', createdAt: serverTimestamp() }));
    await assertSucceeds(setDoc(session(otherTeacher, otherCode), { ownerId: 'otherTeacher', createdAt: serverTimestamp() }));
    await assertFails(getDoc(session(otherTeacher)));
    await assertFails(getDocs(collection(a, 'policy2030Sessions')));
    const owned = await assertSucceeds(getDocs(query(collection(teacher, 'policy2030Sessions'), where('ownerId', '==', 'teacher'))));
    assert.deepEqual(owned.docs.map(item => item.id), [code]);

    for (const [db, uid, team] of [[a, 'a', '1'], [b, 'b', '1'], [c, 'c', '1'], [d, 'd', '2']]) {
      await assertSucceeds(setDoc(student(db, uid), member(uid, team)));
    }
    await assertFails(getDoc(student(a, 'b')));
    await assertFails(updateDoc(student(a, 'b'), { name: 'changed' }));
    await assertFails(getDocs(collection(session(a), 'students')));
    await assertFails(getDocs(collection(session(otherTeacher), 'students')));
    await assertFails(getDoc(slot(d, '1', 'education')));
    await assertFails(updateDoc(student(a, 'a'), { role: 'education' }));
    await assertFails(setDoc(slot(a, '1', 'education'), { uid: 'a' }));

    const racing = await Promise.allSettled([claim(a, 'a', '1', 'education'), claim(b, 'b', '1', 'education')]);
    assert.equal(racing.filter(result => result.status === 'fulfilled').length, 1);
    const winnerIsA = racing[0].status === 'fulfilled';
    const [winnerDb, winner, loserDb, loser] = winnerIsA ? [a, 'a', b, 'b'] : [b, 'b', a, 'a'];
    await assertSucceeds(claim(loserDb, loser, '1', 'science'));
    await assertSucceeds(claim(c, 'c', '1', 'environment'));
    await assertSucceeds(claim(d, 'd', '2', 'education'));
    assert.equal((await getDocs(collection(session(winnerDb), 'teams', '1', 'roles'))).size, 3);
    const multi = writeBatch(winnerDb);
    multi.update(student(winnerDb, winner), { role: 'science' });
    multi.set(slot(winnerDb, '1', 'science'), { uid: winner });
    await assertFails(multi.commit());
    await assertSucceeds(setDoc(student(winnerDb, winner, otherCode), member(winner, '1')));
    await assertSucceeds(claim(winnerDb, winner, '1', 'education', otherCode));

    for (const tokens of [[0], [1, 1], [1, 5], [0, 1, 2], [0, '1']]) {
      await assertFails(updateDoc(student(winnerDb, winner), { tokens }));
    }
    await assertSucceeds(updateDoc(student(winnerDb, winner), { tokens: [0, 4] }));
    await assertFails(updateDoc(student(winnerDb, winner), { tokens: [0, 3] }));
    assert.deepEqual((await getDoc(student(teacher, winner))).data().tokens, [0, 4]);
    await assertFails(deleteDoc(student(teacher, winner)));
    await assertFails(deleteDoc(slot(teacher, '1', 'education')));
    const unauthorized = writeBatch(otherTeacher);
    unauthorized.delete(slot(otherTeacher, '1', 'education'));
    unauthorized.delete(student(otherTeacher, winner));
    await assertFails(unauthorized.commit());
    const reset = writeBatch(teacher);
    reset.delete(slot(teacher, '1', 'education'));
    reset.delete(student(teacher, winner));
    await assertSucceeds(reset.commit());
    assert.equal((await getDoc(student(teacher, winner))).exists(), false);
    await assertSucceeds(setDoc(student(winnerDb, winner), member(winner, '1')));
    await assertSucceeds(claim(winnerDb, winner, '1', 'education'));
    async function joinTeam(team, count) {
      const participants = Array.from({ length: count }, (_, index) => {
        const uid = team + '-student-' + index;
        return { uid, db: user(uid) };
      });
      for (const { db, uid } of participants) {
        await assertSucceeds(setDoc(student(db, uid), member(uid, team)));
      }
      return participants;
    }

    function extraClaim(db, uid, team) {
      const batch = writeBatch(db);
      batch.update(student(db, uid), { role: 'science', extraSeat: true });
      batch.set(slot(db, team, 'extra'), { uid });
      return batch.commit();
    }

    await assertFails(setDoc(student(user('bad-team'), 'bad-team'), member('invalid', '7')));
    const [regularOverflow] = await joinTeam('1', 1);
    await assertFails(extraClaim(regularOverflow.db, regularOverflow.uid, '1'));
    for (const team of ['5', '6']) {
      const [one, two, three, fourth, fifth] = await joinTeam(team, 5);
      await assertFails(extraClaim(fourth.db, fourth.uid, team));
      for (const [person, role] of [[one, 'education'], [two, 'science'], [three, 'environment']]) {
        await assertSucceeds(claim(person.db, person.uid, team, role));
      }
      await assertSucceeds(extraClaim(fourth.db, fourth.uid, team));
      await assertFails(extraClaim(fifth.db, fifth.uid, team));
      await assertFails(deleteDoc(student(teacher, fourth.uid)));
      await assertFails(deleteDoc(slot(teacher, team, 'extra')));
      const resetExtra = writeBatch(teacher);
      resetExtra.delete(slot(teacher, team, 'extra'));
      resetExtra.delete(student(teacher, fourth.uid));
      await assertSucceeds(resetExtra.commit());
      assert.equal((await getDoc(slot(teacher, team, 'science'))).data().uid, two.uid);
      await assertSucceeds(extraClaim(fifth.db, fifth.uid, team));
    }
  } finally {
    await environment.cleanup();
  }
});
