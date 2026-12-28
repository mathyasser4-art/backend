const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const userModel = require('../../../../DB/models/user.model');
const { env } = require('../../../config/env');
const { isFeaturesUnlocked } = require('../../../services/referral.service');

/** Roles that can be given from the account manager. Admins are never made here. */
const ASSIGNABLE_ROLES = ['Student', 'Teacher', 'School'];

/** The PIN is set on the server (ADMIN_VIP_PIN). Without one the page stays closed. */
const requirePin = (req, res, next) => {
    const pin = Buffer.from(String((req.body && req.body.pin) || '').trim());
    const expected = Buffer.from(env.adminPin);
    const isRight = expected.length > 0 && pin.length === expected.length && crypto.timingSafeEqual(pin, expected);
    if (!isRight) return res.status(403).json({ message: 'Invalid Admin PIN' });
    res.locals.accepted = true;
    return next();
};

/** Matches the whole text, upper or lower case, with every character taken literally. */
const exactly = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

// 1. Search user by username, phone, or email
const vipSearch = async (req, res) => {
    try {
        const { identifier } = req.body;
        if (!identifier || !identifier.trim()) {
            return res.status(400).json({ message: 'Identifier is required (username, phone, or email)' });
        }

        const cleanInput = identifier.trim();
        const cleanPhone = cleanInput.replace(/[^\d+]/g, '');

        const orConditions = [
            { userName: cleanInput },
            { userName: { $regex: exactly(cleanInput) } },
            { email: cleanInput.toLowerCase() }
        ];
        if (cleanPhone) {
            orConditions.push({ phone: cleanPhone });
        }

        const user = await userModel.findOne({ $or: orConditions })
            .select('userName phone email role isPaid disable trialStartedAt trialEndsAt coins createdAt createdBy featuresUnlockedUntil sharePassExpiresAt referralCode')
            .populate({ path: 'createdBy', select: 'userName role isPaid' });

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userObj = user.toObject();
        userObj.isFeaturesUnlocked = isFeaturesUnlocked(user);

        return res.json({ message: 'success', user: userObj });
    } catch (error) {
        console.error('VIP search error:', error);
        return res.status(500).json({ message: 'Server error', error: error.message });
    }
};

// 2. Toggle Paid Status (Unlock / Lock)
const vipTogglePaid = async (req, res) => {
    try {
        const { identifier, isPaid } = req.body;
        if (!identifier || !identifier.trim()) {
            return res.status(400).json({ message: 'Identifier is required' });
        }

        const cleanInput = identifier.trim();
        const cleanPhone = cleanInput.replace(/[^\d+]/g, '');

        const orConditions = [
            { userName: cleanInput },
            { userName: { $regex: exactly(cleanInput) } },
            { email: cleanInput.toLowerCase() }
        ];
        if (cleanPhone) {
            orConditions.push({ phone: cleanPhone });
        }

        const user = await userModel.findOne({ $or: orConditions });
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const targetPaidStatus = isPaid !== false; // defaults to true unless explicitly false
        user.isPaid = targetPaidStatus;
        if (targetPaidStatus) {
            user.disable = false;
            user.featuresUnlockedUntil = new Date('2099-12-31T23:59:59.000Z');
        } else {
            user.featuresUnlockedUntil = null;
            user.sharePassExpiresAt = null;
        }
        await user.save();

        let childrenUpdated = 0;
        if (user.role === 'School') {
            const result = await userModel.updateMany(
                { createdBy: user._id },
                { $set: { isPaid: targetPaidStatus, disable: targetPaidStatus ? false : true } }
            );
            childrenUpdated = result.modifiedCount;
        }

        return res.json({
            message: 'success',
            user: {
                _id: user._id,
                userName: user.userName,
                phone: user.phone,
                role: user.role,
                isPaid: user.isPaid,
                disable: user.disable,
                childrenUpdated
            }
        });
    } catch (error) {
        console.error('VIP toggle error:', error);
        return res.status(500).json({ message: 'Server error', error: error.message });
    }
};

// 3. Create New Paid User directly
const vipCreate = async (req, res) => {
    try {
        const { userName, phone, password, role, academy } = req.body;
        if (!userName || !phone || !password) {
            return res.status(400).json({ message: 'Username, phone, and password are required' });
        }

        const cleanPhone = phone.trim().replace(/[^\d+]/g, '');
        const cleanUserName = userName.trim();

        // Check if user already exists
        const existing = await userModel.findOne({
            $or: [
                { userName: { $regex: exactly(cleanUserName) } },
                { phone: cleanPhone }
            ]
        });

        if (existing) {
            existing.isPaid = true;
            existing.disable = false;
            existing.featuresUnlockedUntil = new Date('2099-12-31T23:59:59.000Z');
            if (ASSIGNABLE_ROLES.includes(role) && existing.role !== 'Admin') existing.role = role;
            await existing.save();

            return res.json({
                message: 'success',
                note: 'User already existed, upgraded to Paid VIP',
                user: {
                    _id: existing._id,
                    userName: existing.userName,
                    phone: existing.phone,
                    role: existing.role,
                    isPaid: existing.isPaid,
                    alreadyExisted: true
                }
            });
        }

        let schoolId = null;
        let schoolName = null;
        if (academy) {
            const schoolDoc = await userModel.findOne({
                role: 'School',
                userName: { $regex: exactly(academy.trim()) }
            });
            if (schoolDoc) {
                schoolId = schoolDoc._id;
                schoolName = schoolDoc.userName;
            }
        }

        const saltRounds = parseInt(process.env.SALTROUNDS, 10) || 10;
        const hashedPassword = await bcrypt.hash(password, saltRounds);
        const generatedEmail = `${cleanPhone || cleanUserName.toLowerCase()}@abacusheroes.com`;

        const newUser = new userModel({
            userName: cleanUserName,
            email: generatedEmail,
            phone: cleanPhone,
            password: hashedPassword,
            role: ASSIGNABLE_ROLES.includes(role) ? role : 'Student',
            createdBy: schoolId,
            verify: true,
            disable: false,
            isPaid: true,
            trialStartedAt: new Date(),
            trialEndsAt: new Date(Date.now() + 365 * 10 * 24 * 60 * 60 * 1000), // 10 years
            featuresUnlockedUntil: new Date('2099-12-31T23:59:59.000Z'),
            coins: 500
        });

        await newUser.save();

        return res.json({
            message: 'success',
            user: {
                _id: newUser._id,
                userName: newUser.userName,
                phone: newUser.phone,
                role: newUser.role,
                isPaid: newUser.isPaid,
                schoolName: schoolName || academy,
                alreadyExisted: false
            }
        });
    } catch (error) {
        console.error('VIP create error:', error);
        return res.status(500).json({ message: 'Server error', error: error.message });
    }
};

// 4. List recent signups for quick 1-click unlock
const vipListRecent = async (req, res) => {
    try {

        const users = await userModel.find({})
            .sort({ createdAt: -1 })
            .limit(30)
            .select('userName phone email role isPaid disable createdAt trialEndsAt')
            .populate({ path: 'createdBy', select: 'userName' })
            .lean();

        return res.json({ message: 'success', users });
    } catch (error) {
        console.error('VIP list error:', error);
        return res.status(500).json({ message: 'Server error', error: error.message });
    }
};

// 5. Overall Platform VIP & Access Stats
const vipStats = async (req, res) => {
    try {

        const now = new Date();
        const totalUsers = await userModel.countDocuments({});
        const paidUsers = await userModel.countDocuments({ isPaid: true });
        const activeTrialUsers = await userModel.countDocuments({
            trialEndsAt: { $gt: now },
            isPaid: { $ne: true }
        });
        const expiredTrialUsers = await userModel.countDocuments({
            trialEndsAt: { $lte: now },
            isPaid: { $ne: true }
        });
        const legacyNoTrialUsers = await userModel.countDocuments({
            trialEndsAt: { $exists: false },
            isPaid: { $ne: true }
        });
        const disabledUsers = await userModel.countDocuments({ disable: true });

        // List all paid accounts
        const paidAccountsList = await userModel.find({ isPaid: true })
            .select('userName phone email role paidUntil trialEndsAt createdAt')
            .sort({ createdAt: -1 })
            .lean();

        // Breakdown by role
        const roleBreakdown = await userModel.aggregate([
            { $group: { _id: '$role', count: { $sum: 1 } } }
        ]);

        return res.json({
            message: 'success',
            stats: {
                totalUsers,
                paidUsers,
                activeTrialUsers,
                totalUnlocked: paidUsers + activeTrialUsers,
                expiredTrialUsers,
                legacyNoTrialUsers,
                disabledUsers,
                roleBreakdown
            },
            paidAccountsList
        });
    } catch (error) {
        console.error('VIP stats error:', error);
        return res.status(500).json({ message: 'Server error', error: error.message });
    }
};

// Toggle features lock specifically (Lifetime unlock / lock for games & competitions)
const vipToggleFeaturesLock = async (req, res) => {
    try {
        const { identifier, unlock } = req.body;
        if (!identifier || !identifier.trim()) {
            return res.status(400).json({ message: 'Identifier is required' });
        }

        const cleanInput = identifier.trim();
        const cleanPhone = cleanInput.replace(/[^\d+]/g, '');

        const orConditions = [
            { userName: cleanInput },
            { userName: { $regex: exactly(cleanInput) } },
            { email: cleanInput.toLowerCase() }
        ];
        if (cleanPhone) {
            orConditions.push({ phone: cleanPhone });
        }

        const user = await userModel.findOne({ $or: orConditions });
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const shouldUnlock = unlock !== false;
        if (shouldUnlock) {
            user.featuresUnlockedUntil = new Date('2099-12-31T23:59:59.000Z');
        } else {
            user.featuresUnlockedUntil = null;
            user.sharePassExpiresAt = null;
        }
        await user.save();


        return res.json({
            message: 'success',
            user: {
                _id: user._id,
                userName: user.userName,
                phone: user.phone,
                role: user.role,
                featuresUnlockedUntil: user.featuresUnlockedUntil,
                isFeaturesUnlocked: isFeaturesUnlocked(user)
            }
        });
    } catch (error) {
        console.error('VIP toggle features lock error:', error);
        return res.status(500).json({ message: 'Server error', error: error.message });
    }
};

module.exports = {
    requirePin,
    vipSearch,
    vipTogglePaid,
    vipCreate,
    vipListRecent,
    vipStats,
    vipToggleFeaturesLock
};

