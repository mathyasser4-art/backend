const userModel = require('../../../../DB/models/user.model')
const classModel = require('../../../../DB/models/class.model')
const schoolSubjectModel = require('../../../../DB/models/schoolSubject.model')
const bcrypt = require('bcryptjs');

const getSchool = async (req, res) => {
    try {
        const allSchools = await userModel.find({ role: { $in: ["School", "Grade"] } }).select('userName email disable role')
        if (allSchools.length != 0) {
            res.json({ message: "success", allSchools })
        } else {
            res.json({ message: "There is no any school yet." })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const addSchool = async (req, res) => {
    try {
        const { userName, password } = req.body
        const findSchool = await userModel.findOne({ userName })
        if (findSchool) {
            res.json({ message: "This name is already registered" })
        } else {
            try {
                const hashPassword = await bcrypt.hash(password, parseInt(process.env.SALTROUNDS))
                req.body.password = hashPassword
            } catch (bcryptError) {
                return res.status(500).json({ message: 'Error hashing password' })
            }
            req.body.verify = true
            req.body.role = req.body.role || 'Grade'
            const addSchool = new userModel(req.body)
            await addSchool.save()
            const allSchools = await userModel.find({ role: { $in: ["School", "Grade"] } }).select('userName email disable role')
            res.json({ message: "success", allSchools })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const updateSchool = async (req, res) => {
    try {
        const { schoolID } = req.params
        if (req.body.password != undefined) {
            try {
                const hashPassword = await bcrypt.hash(req.body.password, parseInt(process.env.SALTROUNDS))
                req.body.password = hashPassword
            } catch (bcryptError) {
                return res.status(500).json({ message: 'Error hashing password' })
            }
        }
        const updateSchool = await userModel.findByIdAndUpdate(schoolID, req.body)
        if (updateSchool) {
            const allSchools = await userModel.find({ role: { $in: ["School", "Grade"] } }).select('userName email disable role')
            res.json({ message: "success", allSchools })
        } else {
            res.json({ message: "This account is not found" })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const deleteSchool = async (req, res) => {
    try {
        const { schoolID } = req.params
        const findSchool = await userModel.findById(schoolID)
        if (findSchool) {
            const findEmployee = await userModel.find({ createdBy: schoolID })
            if (findEmployee.length != 0) {
                res.json({ message: "There are many people linked to this account, such as teachers, students and it, so delete their accounts first." })
            } else {
                const findClasses = await classModel.find({ school: schoolID })
                if (findClasses.length != 0) {
                    res.json({ message: "There are many classes linked to this account, so delete this classes first." })
                } else {
                    const findSubjects = await schoolSubjectModel.find({ school: schoolID })
                    if (findSubjects.length != 0) {
                        res.json({ message: "There are many subjects linked to this account, so delete this subjects first." })
                    } else {
                        await userModel.findByIdAndDelete(schoolID)
                        const allSchools = await userModel.find({ role: { $in: ["School", "Grade"] } }).select('userName email disable role')
                        res.json({ message: "success", allSchools })
                    }
                }
            }
        } else {
            res.json({ message: "This account is not found" })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const disableSchool = async (req, res) => {
    try {
        const { schoolID } = req.params
        const findSchool = await userModel.findById(schoolID)
        if (findSchool) {
            if (findSchool.disable) {
                await userModel.findByIdAndUpdate(schoolID, { disable: false })
                await userModel.updateMany({ createdBy: schoolID }, { disable: false })
            } else {
                await userModel.findByIdAndUpdate(schoolID, { disable: true })
                await userModel.updateMany({ createdBy: schoolID }, { disable: true })
            }
            const allSchools = await userModel.find({ role: { $in: ["School", "Grade"] } }).select('userName email disable role')
            res.json({ message: "success", allSchools })
        } else {
            res.json({ message: "This account is not found" })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const registerTeachers = async (req, res) => {
    try {
        const schoolID = (req.userData.role === 'IT' || req.userData.role === 'Teacher') ? (req.userData.createdBy?._id || req.userData.createdBy || req.userData._id) : req.userData._id;
        const payload = req.body;
        const teachersArray = Array.isArray(payload) ? payload : (payload.teachers || [payload]);

        const processed = [];

        for (const item of teachersArray) {
            if (!item.teacherName && !item.userName) continue;

            const name = item.teacherName || item.userName;
            let existingTeacher = await userModel.findOne({ userName: name, role: 'Teacher', createdBy: schoolID });

            if (!existingTeacher && item.password) {
                const hashPassword = await bcrypt.hash(item.password, parseInt(process.env.SALTROUNDS) || 10);
                existingTeacher = new userModel({
                    userName: name,
                    email: item.email || `${name.replace(/[^\w]/g, '').toLowerCase()}_${Date.now()}@teacher.com`,
                    password: hashPassword,
                    role: 'Teacher',
                    verify: true,
                    disable: false,
                    createdBy: schoolID,
                    maxStudents: item.maxStudents || 0
                });
                await existingTeacher.save();
            }

            if (existingTeacher && Array.isArray(item.groups)) {
                for (const grp of item.groups) {
                    const groupName = grp.groupName || grp.class;
                    if (!groupName) continue;

                    let existingClass = await classModel.findOne({ class: groupName, school: schoolID });
                    if (!existingClass) {
                        existingClass = new classModel({
                            class: groupName,
                            school: schoolID,
                            teachers: [existingTeacher._id]
                        });
                        await existingClass.save();
                    } else {
                        await classModel.findByIdAndUpdate(existingClass._id, { $addToSet: { teachers: existingTeacher._id } });
                    }

                    await userModel.findByIdAndUpdate(existingTeacher._id, { $addToSet: { classList: existingClass._id } });
                }
            }

            processed.push(existingTeacher || item);
        }

        res.json({ message: "success", data: processed });
    } catch (error) {
        res.status(502).json({ message: error.message });
    }
}

module.exports = { addSchool, getSchool, updateSchool, deleteSchool, disableSchool, registerTeachers }