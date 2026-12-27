import { collection, doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { helpRoomOf } from "@/lib/chat";
import { reminderText, verifyState, type VerifyState } from "@/lib/verifyStatus";
import type { UserProfile, Verification } from "@/lib/types";

interface Sender {
  uid: string;
  fullName: string;
  /** Badge shown on the message: "Super Admin", the admin's position, or "". */
  role: string;
}

/**
 * Sends a resident a chat message (their private help room, the same as "Mag-chat") that says what they
 * still need to do to be verified. The admins' help inbox line is written in the same batch, as the chat page does.
 * Returns the state the message was based on.
 */
export async function sendVerifyReminder(person: Pick<UserProfile, "fullName" | "purok" | "contact" | "birthday"> & { uid: string }, sender: Sender): Promise<VerifyState> {
  const v = await getDoc(doc(db, "verifications", person.uid));
  const state = verifyState(person, v.exists() ? (v.data() as Verification) : null, false);
  const text = reminderText(person.fullName.split(/\s+/)[0] || person.fullName, state).slice(0, 500);
  const room = helpRoomOf(person.uid);
  const batch = writeBatch(db);
  batch.set(doc(collection(db, "chatRooms", room, "messages")), {
    text,
    photo: "",
    authorId: sender.uid,
    authorName: sender.fullName,
    authorRole: sender.role,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, "helpChats", person.uid), { uid: person.uid, name: person.fullName || "Residente", lastText: text.slice(0, 80), lastAt: serverTimestamp(), lastFrom: "staff" }, { merge: true });
  await batch.commit();
  return state;
}
