const assignmentModel = require('../../../../DB/models/assignment.model')
const answerModel = require('../../../../DB/models/answer.model')
const cloudinaryConfig = require('../../../services/cloudinary')
const cloudinary = require("cloudinary").v2;
cloudinaryConfig()

const createAssignment = async (req, res) => {
    try {
        const teacherID = req.userData._id
        const today = new Date().toISOString().slice(0, 10)
        req.body.createdAt = today
        req.body.createdBy = teacherID
        const addAssignment = new assignmentModel(req.body)
        await addAssignment.save()

        res.json({ message: "success" })
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const getAssignment = async (req, res) => {
    try {
        const teacherID = req.userData._id
        const allAssignment = await assignmentModel.find({ createdBy: teacherID }).populate({ path: 'questions', select: '-correctAnswer -questionPicID -wrongAnswerID -chapter' }).sort({ _id: -1 })
        if (allAssignment.length != 0) {
            res.json({ message: "success", allAssignment })
        } else {
            res.json({ message: "There is no any assignment yet." })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const updateAssignment = async (req, res) => {
    try {
        const teacherID = req.userData._id
        const { assignmentID } = req.params
        const findAssignment = await assignmentModel.findOne({ _id: assignmentID, createdBy: teacherID })
        if (findAssignment) {
            const updateAssignment = await assignmentModel.findByIdAndUpdate(assignmentID, { ...req.body, createdBy: teacherID })
            if (updateAssignment) {
                const getAssignment = await assignmentModel.find({ createdBy: teacherID }).select('-createdBy').populate([{ path: 'questions', select: '-chapter' }, { path: 'classes', select: 'class' }, { path: 'students.solveBy', select: 'userName' }]).sort({ _id: -1 })
                res.json({ message: "success", allAssignment: getAssignment })
            } else {
                res.json({ message: "an error is happend" })
            }
        } else {
            res.json({ message: "This assignment is not found" })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const deleteAssignment = async (req, res) => {
    try {
        const teacherID = req.userData._id
        const { assignmentID } = req.params
        const removeAssignment = await assignmentModel.findOneAndDelete({ _id: assignmentID, createdBy: teacherID })
        if (removeAssignment) {
            const getAssignment = await assignmentModel.find({ createdBy: teacherID }).select('-createdBy').populate([{ path: 'questions', select: '-chapter' }, { path: 'classes', select: 'class' }, { path: 'students.solveBy', select: 'userName' }]).sort({ _id: -1 })
            res.json({ message: "success", allAssignment: getAssignment })
        } else {
            res.json({ message: "This assignment is not found" })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

// Give an assignment again as a new copy
const duplicateAssignment = async (req, res) => {
    try {
        const teacherID = req.userData._id;
        const { assignmentID } = req.params;

        // Find the original assignment
        const originalAssignment = await assignmentModel.findById(assignmentID);

        if (!originalAssignment) {
            return res.status(404).json({ message: "Original assignment not found" });
        }

        // Verify teacher owns this assignment
        if (String(originalAssignment.createdBy) !== String(teacherID)) {
            return res.status(403).json({ message: "You don't have permission to duplicate this assignment" });
        }

        // Create new assignment based on original, but with new data from request
        const today = new Date().toISOString().slice(0, 10);

        const newAssignmentData = {
            // Copy from original assignment
            questions: originalAssignment.questions, // Same questions
            totalPoints: originalAssignment.totalPoints, // Same total points

            // Use new data from request body (title, dates, timer, attempts, classes)
            title: req.body.title,
            timer: req.body.timer,
            attemptsNumber: req.body.attemptsNumber || 1,
            classes: req.body.classes,

            // New metadata
            createdBy: teacherID,
            createdAt: today,
            students: [] // Start with no students (they haven't taken it yet)
        };

        const newAssignment = new assignmentModel(newAssignmentData);
        await newAssignment.save();

        // Get all assignments to return to frontend
        const allAssignments = await assignmentModel
            .find({ createdBy: teacherID })
            .select('-createdBy')
            .populate([
                { path: 'questions', select: '-chapter' },
                { path: 'classes', select: 'class' },
                { path: 'students.solveBy', select: 'userName' }
            ])
            .sort({ _id: -1 });

        res.json({
            message: "success",
            allAssignment: allAssignments,
            newAssignmentId: newAssignment._id
        });

    } catch (error) {
        console.error('=== duplicateAssignment ERROR ===');
        console.error('Error details:', error.message);
        console.error('Stack trace:', error.stack);
        res.status(502).json({ message: error.message });
    }
};

const getStudentResults = async (req, res) => {
    try {
        const { assignmentID } = req.params;
        const teacherID = req.userData._id;

        // Get the assignment and verify teacher owns it
        const assignment = await assignmentModel.findById(assignmentID)
            .populate('questions');

        if (!assignment) {
            return res.status(404).json({ message: "Assignment not found" });
        }

        // Check permissions: allow assignment creator OR School / IT / Supervisor / Admin accounts
        if (req.userData) {
            const userRole = req.userData.role;
            const isOwner = String(assignment.createdBy) === String(req.userData._id);
            const isSchoolOrAdmin = userRole === 'School' || userRole === 'IT' || userRole === 'Supervisor' || userRole === 'Admin';

            if (!isOwner && !isSchoolOrAdmin) {
                return res.status(403).json({ message: "Access denied - You don't have permission to view this assignment's reports" });
            }
        }

        // Get all answers for this assignment with student information

        const answers = await answerModel.find({ assignment: assignmentID })
            .populate('solveBy', 'userName email')
            .select('total questionsNumber time createdAt updatedAt completedAt attemptNumber questions');

        // Calculate total points from assignment questions
        let totalPoints = 0;
        if (assignment.questions && assignment.questions.length > 0) {
            // You might need to populate questions to get points, or use assignment.totalPoints if available
            totalPoints = assignment.totalPoints || assignment.questions.reduce((sum, q) => sum + (q.questionPoints || 0), 0);
        }

        const totalQuestionsCount = assignment.questions ? assignment.questions.length : 0;

        const students = answers.map(answer => {
            // Deduplicate questions to get the actual correct score and question count
            const uniqueQuestionsMap = new Map();
            answer.questions.forEach(q => {
                if (q.question) {
                    uniqueQuestionsMap.set(q.question.toString(), q);
                }
            });
            const uniqueQuestions = Array.from(uniqueQuestionsMap.values());

            // Recalculate score from unique questions
            const uniqueScore = uniqueQuestions.reduce((sum, q) => sum + (q.isCorrect ? (q.point || 0) : 0), 0);

            const percentage = totalPoints > 0 ? Math.round((uniqueScore / totalPoints) * 100) : 0;
            const isCompleted = !!answer.completedAt || (totalQuestionsCount > 0 && uniqueQuestions.length >= totalQuestionsCount);
            const status = isCompleted ? 'completed' : 'in_progress';

            return {
                _id: answer._id,
                studentId: answer.solveBy?._id || answer.solveBy,
                userName: answer.solveBy?.userName || 'Unknown Student',
                email: answer.solveBy?.email || '',
                answeredQuestions: uniqueQuestions.length,
                score: uniqueScore,
                totalPossible: totalPoints,
                timeSpent: answer.time || '0:00',
                percentage: percentage,
                isCompleted: isCompleted,
                status: status,
                attemptNumber: answer.attemptNumber || 1,
                completedAt: answer.completedAt || (isCompleted ? answer.updatedAt || answer.createdAt : null),
                startedAt: answer.createdAt,
                totalQuestions: totalQuestionsCount
            };
        });

        res.json({
            message: "success",
            students,
            assignment: {
                _id: assignment._id,
                title: assignment.title,
                totalPoints: totalPoints,
                totalQuestions: assignment.questions ? assignment.questions.length : 0,
                createdAt: assignment.createdAt
            }
        });
    } catch (error) {
        console.error('Error in getStudentResults:', error);
        res.status(502).json({ message: error.message });
    }
};

const getAssignmentByClass = async (req, res) => {
    try {
        const { classID } = req.params;
        const allAssignment = await assignmentModel.find({ classes: classID })
            .populate([{ path: 'questions', select: '-chapter -correctAnswer -questionPicID -wrongAnswerID' }, { path: 'classes', select: 'class' }, { path: 'students.solveBy', select: 'userName' }])
            .sort({ _id: -1 });

        if (allAssignment.length != 0) {
            res.json({ message: "success", allAssignment });
        } else {
            res.json({ message: "There is no any assignment yet." });
        }
    } catch (error) {
        res.status(502).json({ message: error.message });
    }
};

module.exports = {
    createAssignment,
    getAssignment,
    updateAssignment,
    deleteAssignment,
    getStudentResults,
    duplicateAssignment,
    getAssignmentByClass
}
