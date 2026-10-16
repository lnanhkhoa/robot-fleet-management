import mongoose from 'mongoose';

export const connectDB = async (): Promise<void> => {
  try {
    await mongoose.connect('mongodb://localhost:27017/robot-fleet', {});
    console.log('✅ Connected to MongoDB');
  } catch (error) {
    process.exit(1);
  }
};

export const models = {};
