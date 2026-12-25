const mongoose = require('mongoose');

/**
 * Confirmed slot bookings for Placement Workshop / drive events requiring
 * pre-verified mentor-task completion across SQL, Python, and Data Science.
 */
const placementSlotBookingSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['confirmed', 'cancelled'],
      default: 'confirmed',
      index: true,
    },
    bookedAt: {
      type: Date,
      default: Date.now,
    },
    taskSnapshot: {
      sql: {
        completed: { type: Number, default: 0 },
        total: { type: Number, default: 0 },
      },
      python: {
        completed: { type: Number, default: 0 },
        total: { type: Number, default: 0 },
      },
      dataScience: {
        completed: { type: Number, default: 0 },
        total: { type: Number, default: 0 },
      },
    },
  },
  { timestamps: true }
);

placementSlotBookingSchema.index({ eventId: 1, studentId: 1 }, { unique: true });

placementSlotBookingSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('PlacementSlotBooking', placementSlotBookingSchema);
