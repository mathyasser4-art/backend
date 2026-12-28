const mongoose = require('mongoose')

const userSchema = new mongoose.Schema({
    userName: {
        type: String,
        required: [true, 'Username is required'],
        minlength: [3, 'Username must be at least 3 characters long'],
        maxlength: [45, ' User name must not exceed 45 characters'],
        index: true
    },
    email: {
        type: String,
        required: [true, 'Email is required'],
        index: true
    },
    password: String,
    verify:{
        type: Boolean,
        default: false 
    },
    disable:{
        type: Boolean,
        default: false 
    },
    role: {
        type: String,
        default: "User",
        enum: ['User', 'Admin', 'Organization', 'School', 'Grade', 'Teacher', 'Student', 'IT', 'Supervisor'] 
    },
    checkresetPasswordCode:{
        type: Boolean,
        default: false 
    },
    class:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "class"
    }, 
    classList:{
        type: [mongoose.Schema.Types.ObjectId],
        ref: "class"
    }, 
    teacherList:{
        type: [mongoose.Schema.Types.ObjectId],
        ref: "user"
    }, 
    schoolsList:{
        type: [mongoose.Schema.Types.ObjectId],
        ref: "user"
    },
    organization:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "user"
    },
    subject:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "schoolSubject"
    },
    assignedSystemList: {
        type: [mongoose.Schema.Types.ObjectId],
        ref: "system",
        default: []
    },
    createdBy:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "user"
    },
    teacher:{
        type: mongoose.Schema.Types.ObjectId,
        ref: "user"
    },
    maxStudents: {
        type: Number,
        default: 0
    },
    verificationCode: String,
    resetPasswordCode: String,
    // The code, and the permission it gives to set a new password, end at this time
    resetPasswordExpiresAt: Date,
    coins: {
        type: Number,
        default: 0
    },
    unlockedItems: {
        type: [String],
        default: []
    },
    currentAvatarBorder: {
        type: String,
        default: null
    },
    currentCarSkin: {
        type: String,
        default: null
    },
    currentTankSkin: {
        type: String,
        default: null
    },
    trialStartedAt: {
        type: Date,
        default: null
    },
    trialEndsAt: {
        type: Date,
        default: null
    },
    isPaid: {
        type: Boolean,
        default: false
    },
    phone: {
        type: String,
        default: null,
        index: true
    },
    referralCode: {
        type: String,
        sparse: true,
        uppercase: true,
        trim: true,
        index: true
    },
    referredBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "user",
        default: null
    },
    featuresUnlockedUntil: {
        type: Date,
        default: null
    },
    sharePassExpiresAt: {
        type: Date,
        default: null
    },
    referralCount: {
        type: Number,
        default: 0
    }
});

userSchema.index({ userName: 1 });
userSchema.index({ email: 1 });
userSchema.index({ phone: 1 });

const userModel = mongoose.model('user', userSchema)
module.exports = userModel