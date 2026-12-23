import mongoose, { Schema, type InferSchemaType } from 'mongoose';

const meetingSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    hostKeyHash: { type: String, required: true },
    status: { type: String, enum: ['active', 'ended'], default: 'active', required: true },
    /** participantIds currently holding a seat; never more than two. */
    seats: { type: [String], default: [] },
    endedAt: Date,
  },
  { timestamps: true },
);

const participantSchema = new Schema(
  {
    meetingCode: { type: String, required: true },
    participantId: { type: String, required: true, unique: true },
    tokenHash: { type: String, required: true },
    name: { type: String, required: true },
    role: { type: String, enum: ['host', 'guest'], required: true },
    online: { type: Boolean, default: false },
    lastSeenAt: { type: Date, default: Date.now },
    leftAt: Date,
  },
  { timestamps: true },
);
participantSchema.index({ meetingCode: 1, tokenHash: 1 });

const messageSchema = new Schema(
  {
    meetingCode: { type: String, required: true },
    participantId: { type: String, required: true },
    name: { type: String, required: true },
    text: { type: String, required: true },
    /** Chosen by the sender so a retried send is stored once. */
    clientId: { type: String, required: true },
  },
  { timestamps: true },
);
messageSchema.index({ meetingCode: 1, participantId: 1, clientId: 1 }, { unique: true });
messageSchema.index({ meetingCode: 1, createdAt: 1 });

export const Meeting = mongoose.model('Meeting', meetingSchema);
export const Participant = mongoose.model('Participant', participantSchema);
export const Message = mongoose.model('Message', messageSchema);
export type ParticipantDoc = InferSchemaType<typeof participantSchema>;
export type MessageDoc = InferSchemaType<typeof messageSchema> & { createdAt?: Date; _id: unknown };
