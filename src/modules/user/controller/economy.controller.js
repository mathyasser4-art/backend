const mongoose = require('mongoose');
const userModel = require('../../../../DB/models/user.model');

// Define available items in the shop and their prices
const SHOP_ITEMS = {
  // Avatar Borders
  border_gold: { type: 'avatarBorder', price: 100, name: 'Gold Border' },
  border_neon: { type: 'avatarBorder', price: 250, name: 'Neon Glow Border' },
  border_fire: { type: 'avatarBorder', price: 500, name: 'Fire Border' },
  // Car Skins
  car_red: { type: 'carSkin', price: 150, name: 'Red Racer', color: '#ef4444' },
  car_purple: { type: 'carSkin', price: 150, name: 'Purple Phantom', color: '#a855f7' },
  car_gold: { type: 'carSkin', price: 500, name: 'Golden Champion', color: '#fbbf24' },
  // Tank Skins
  tank_red: { type: 'tankSkin', price: 150, name: 'Red Destroyer', color: '#ef4444' },
  tank_gold: { type: 'tankSkin', price: 500, name: 'Golden Tank', color: '#fbbf24' },
};

const getShopItems = async (req, res) => {
  try {
    res.json({ message: 'success', items: SHOP_ITEMS });
  } catch (error) {
    res.status(502).json({ message: error.message });
  }
};

const buyItem = async (req, res) => {
  try {
    const { itemId } = req.body;
    const item = Object.hasOwn(SHOP_ITEMS, itemId) ? SHOP_ITEMS[itemId] : null;
    if (!item) {
      return res.status(404).json({ message: 'Item not found in shop' });
    }

    // Paid and unlocked in one step: a double click can't pay twice
    const user = await userModel.findOneAndUpdate(
      { _id: req.userData._id, coins: { $gte: item.price }, unlockedItems: { $ne: itemId } },
      { $inc: { coins: -item.price }, $addToSet: { unlockedItems: itemId } },
      { new: true },
    );
    if (!user) {
      const owns = await userModel.exists({ _id: req.userData._id, unlockedItems: itemId });
      return res
        .status(400)
        .json({ message: owns ? 'You already own this item' : 'Not enough coins' });
    }

    res.json({ message: 'success', coins: user.coins, unlockedItems: user.unlockedItems });
  } catch (error) {
    res.status(502).json({ message: error.message });
  }
};

const equipItem = async (req, res) => {
  try {
    const userId = req.userData._id;
    const { itemId } = req.body;

    const item = SHOP_ITEMS[itemId];
    if (!item && itemId !== null) {
      return res.status(404).json({ message: 'Item not found' });
    }

    const user = await userModel.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (itemId !== null && (!user.unlockedItems || !user.unlockedItems.includes(itemId))) {
      return res.status(400).json({ message: 'You do not own this item' });
    }

    if (itemId === null) {
      // Logic to unequip could be requested by specifying type
      const { type } = req.body;
      if (type === 'avatarBorder') user.currentAvatarBorder = null;
      if (type === 'carSkin') user.currentCarSkin = null;
      if (type === 'tankSkin') user.currentTankSkin = null;
    } else {
      if (item.type === 'avatarBorder') user.currentAvatarBorder = itemId;
      if (item.type === 'carSkin') user.currentCarSkin = itemId;
      if (item.type === 'tankSkin') user.currentTankSkin = itemId;
    }

    await user.save();
    res.json({
      message: 'success',
      currentAvatarBorder: user.currentAvatarBorder,
      currentCarSkin: user.currentCarSkin,
      currentTankSkin: user.currentTankSkin,
    });
  } catch (error) {
    res.status(502).json({ message: error.message });
  }
};

const tipStudent = async (req, res) => {
  try {
    const teacherId = req.userData._id;
    const { studentId } = req.body;
    const amount = Number(req.body.amount);

    if (!Number.isInteger(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Invalid tip amount' });
    }
    if (req.userData.role !== 'Teacher') {
      return res.status(403).json({ message: 'Only teachers can tip students' });
    }
    const student = mongoose.isValidObjectId(studentId)
      ? await userModel.exists({ _id: studentId, role: 'Student' })
      : null;
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    // Only takes the coins when they are really there, also for two tips at once
    const teacher = await userModel.findOneAndUpdate(
      { _id: teacherId, coins: { $gte: amount } },
      { $inc: { coins: -amount } },
      { new: true },
    );
    if (!teacher) {
      return res.status(400).json({ message: 'Not enough coins to tip' });
    }
    await userModel.updateOne({ _id: studentId }, { $inc: { coins: amount } });

    res.json({ message: 'success', coins: teacher.coins });
  } catch (error) {
    res.status(502).json({ message: error.message });
  }
};

module.exports = {
  getShopItems,
  buyItem,
  equipItem,
  tipStudent,
};
