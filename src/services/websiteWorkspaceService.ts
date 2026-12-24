// @ts-nocheck
async function database() {
  const { connectToDatabase, getDatabase } = await import('@/lib/mongodb');
  await connectToDatabase();
  return getDatabase();
}

export async function saveContactMessage(input) {
  const db = await database();
  const now = new Date();
  const result = await db.collection('contact_messages').insertOne({ ...input, status: 'unread', created_at: now });
  return result.insertedId.toString();
}

export async function listContactMessages() {
  const db = await database();
  const docs = await db.collection('contact_messages').find().sort({ created_at: -1 }).limit(500).toArray();
  return docs.map(({ _id, ...doc }) => ({ ...doc, id: _id.toString() }));
}

export async function listCalendarMeetings() {
  const db = await database();
  const docs = await db.collection('calendar_meetings').find().sort({ date: 1, time: 1 }).toArray();
  return docs.map(({ _id, ...doc }) => ({ ...doc, id: _id.toString() }));
}

export async function createCalendarMeeting(input, actor) {
  const db = await database();
  const now = new Date();
  const doc = { ...input, status: 'scheduled', created_by: actor, created_at: now };
  const result = await db.collection('calendar_meetings').insertOne(doc);
  return { ...doc, id: result.insertedId.toString() };
}
