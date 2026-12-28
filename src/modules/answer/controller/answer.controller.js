const questionModel = require('../../../../DB/models/question.model')
const answerModel = require('../../../../DB/models/answer.model')
const assignmentModel = require('../../../../DB/models/assignment.model')
const checkAnswer = require('../../../services/checkAnswer')
const normalizeAnswer = require('../../../services/normalizeAnswer')
const cloudinaryConfig = require('../../../services/cloudinary')
const cloudinary = require("cloudinary").v2;
cloudinaryConfig()
const fs = require('fs');

const getResult = async (req, res) => {
    try {
        const { assignmentID } = req.params;
        const { time } = req.query;
        const studentID = req.userData._id;

        // Get current attempt number from assignment
        const assignmentDoc = await assignmentModel.findById(assignmentID);
        const studentRecord = assignmentDoc.students?.find(s => String(s.solveBy) === String(studentID));
        const currentAttemptNumber = studentRecord?.attempts || 1;

        // Find answer for THIS specific attempt
        const findAnswer = await answerModel.findOne({
            solveBy: studentID,
            assignment: assignmentID,
            attemptNumber: currentAttemptNumber
        });

        if (findAnswer) {
            findAnswer.time = time || "0:00";

            const assignment = await assignmentModel.findById(assignmentID)
                .populate({
                    path: 'questions',
                    select: 'questionPoints correctAnswer typeOfAnswer answer correctPicAnswer autoCorrect'
                });

            let totalSummation = 0;
            let studentTotalScore = 0;

            if (assignment && assignment.questions) {
                assignment.questions.forEach(question => {
                    totalSummation += question.questionPoints;

                    const studentAnswerForQuestion = findAnswer.questions.find(
                        (ans) => ans.question.toString() === question._id.toString()
                    );

                    if (studentAnswerForQuestion) {
                        let isCorrect = false;

                        // Auto-grade all question types using the same logic as checkAnswer service
                        if (question.typeOfAnswer === 'MCQ') {

                            // MCQ: Normalize and compare answers
                            // FIX: Check for undefined/null instead of falsy to handle "0" answers
                            if (studentAnswerForQuestion.firstAnswer !== undefined &&
                                studentAnswerForQuestion.firstAnswer !== null) {

                                const normalizedStudentAnswer = normalizeAnswer(studentAnswerForQuestion.firstAnswer);
                                const normalizedCorrectAnswer = normalizeAnswer(question.correctAnswer);

                                isCorrect = normalizedCorrectAnswer === normalizedStudentAnswer;
                            }
                        } else if (question.typeOfAnswer === 'Essay') {

                            // Essay: Normalize and check if answer is in the answer array (case-insensitive)
                            // FIX: Check for undefined/null instead of falsy to handle "0" or "" answers
                            if (studentAnswerForQuestion.firstAnswer !== undefined &&
                                studentAnswerForQuestion.firstAnswer !== null &&
                                question.answer && question.answer.length > 0) {

                                const normalizedStudentAnswer = normalizeAnswer(studentAnswerForQuestion.firstAnswer, { toLowerCase: true });

                                // Check if normalized student answer matches any normalized correct answer
                                isCorrect = question.answer.some(correctAns => {
                                    const normalizedCorrectAnswer = normalizeAnswer(correctAns, { toLowerCase: true });
                                    return normalizedCorrectAnswer === normalizedStudentAnswer;
                                });
                            }
                        } else if (question.typeOfAnswer === 'Graph') {
                            // Graph: Compare uploaded image URL with correctPicAnswer
                            if (studentAnswerForQuestion.stepPicture &&
                                studentAnswerForQuestion.stepPicture.secure_url &&
                                question.correctPicAnswer) {

                                const normalizedStudentAnswer = normalizeAnswer(studentAnswerForQuestion.stepPicture.secure_url);
                                const normalizedCorrectAnswer = normalizeAnswer(question.correctPicAnswer);

                                isCorrect = normalizedCorrectAnswer === normalizedStudentAnswer;
                            }
                        }

                        // Assign points based on correctness

                        if (isCorrect) {
                            studentTotalScore += question.questionPoints;
                            studentAnswerForQuestion.point = question.questionPoints;
                        } else {
                            studentAnswerForQuestion.point = 0;
                        }
                        studentAnswerForQuestion.isCorrect = isCorrect;

                    }
                });
            }

            findAnswer.total = studentTotalScore;

            // FIX: Don't modify attempts when getting result
            // Attempts are incremented when student OPENS the assignment (in getAssignmentDetails)
            // Not when they finish it. The old code was setting attempts = attemptsNumber,
            // which incorrectly marked the assignment as "completed" immediately after first submission

            // Mark completion time for this attempt
            if (!findAnswer.completedAt) {
                findAnswer.completedAt = new Date();

                // Economy: Award coins based on score
                try {
                    const userModel = require('../../../../DB/models/user.model');
                    const student = await userModel.findById(studentID);
                    if (student) {
                        if (student.role === 'Teacher' || student.role === 'School') {
                            student.coins = (student.coins || 0) + 50;
                            await student.save();
                        } else {
                            const coinsEarned = Math.floor(findAnswer.total) || 0;
                            if (coinsEarned > 0) {
                                student.coins = (student.coins || 0) + coinsEarned;
                                await student.save();
                            }

                            // Economy: Reward teacher for student completion
                            if (assignment && assignment.createdBy) {
                                const teacher = await userModel.findById(assignment.createdBy);
                                if (teacher) {
                                    teacher.coins = (teacher.coins || 0) + 10;
                                    await teacher.save();
                                }
                            }
                        }
                    }
                } catch (err) {
                    console.error('Failed to award coins:', err);
                }
            }

            await findAnswer.save();

            res.json({
                message: "success",
                result: {
                    total: findAnswer.total,
                    questionsNumber: findAnswer.questions.length,
                    time: findAnswer.time
                },
                totalSummation,
            });
        } else {
            res.status(404).json({ message: "Student answers not found" });
        }
    } catch (error) {
        console.error('=== getResult ERROR ===');
        console.error('Error details:', error.message);
        console.error('Stack trace:', error.stack);
        res.status(500).json({ message: "An error occurred while calculating the result.", error: error.message });
    }
};

const checkAssinmentAnswer = async (req, res) => {
    try {
        const { questionID, assignmentID } = req.params;
        const studentID = req.userData._id;

        const { firstAnswer, secondAnswer, thirdAnswer, fourthAnswer, questionAnswer } = req.body;

        const question = await questionModel.findById(questionID);
        if (!question) {
            return res.status(404).json({ message: "Question not found" });
        }

        // Get current attempt number from assignment
        const assignment = await assignmentModel.findById(assignmentID);
        const studentRecord = assignment.students?.find(s => String(s.solveBy) === String(studentID));
        const currentAttemptNumber = studentRecord?.attempts || 1;

        // Find answer document for THIS specific attempt
        let findAnswer = await answerModel.findOne({
            solveBy: studentID,
            assignment: assignmentID,
            attemptNumber: currentAttemptNumber
        });

        if (!findAnswer) {
            findAnswer = await answerModel.create({
                solveBy: studentID,
                assignment: assignmentID,
                attemptNumber: currentAttemptNumber,
                questionsNumber: 0,
                questions: []
            });
        }

        const questionIndex = findAnswer.questions.findIndex(q => q.question.toString() === questionID);

        // Determine the answer to save and check
        // questionAnswer is sent from frontend at exam end, firstAnswer is sent during quiz
        // FIX: Use proper null/undefined check to handle "0" answers
        const answerToSave = (questionAnswer !== undefined && questionAnswer !== null) ? questionAnswer : firstAnswer;

        let answerToCheck = answerToSave;
        let stepPicture = null;

        if (question.typeOfAnswer === 'Graph' && req.file) {
            const { secure_url, public_id } = await cloudinary.uploader.upload(req.file.path, { folder: `abacus-heroes/assignments/${assignmentID}/questions/${questionID}/answers` });
            stepPicture = { secure_url, public_id };
            answerToCheck = secure_url;

            if (questionIndex > -1) {
                findAnswer.questions[questionIndex].stepPicture = stepPicture;
            }
            fs.unlinkSync(req.file.path);
        }

        // Check if the answer is correct using the checkAnswer service
        const isCorrect = checkAnswer(question, answerToCheck);

        // Atomic duplicate-safe database update
        // 1. Try to update existing question answer if it exists in the array
        const updateResult = await answerModel.updateOne(
            {
                _id: findAnswer._id,
                "questions.question": questionID
            },
            {
                $set: {
                    ...(answerToSave !== undefined && answerToSave !== null && !stepPicture ? { "questions.$.firstAnswer": answerToSave } : {}),
                    ...(secondAnswer !== undefined && secondAnswer !== null ? { "questions.$.secondAnswer": secondAnswer } : {}),
                    ...(thirdAnswer !== undefined && thirdAnswer !== null ? { "questions.$.thirdAnswer": thirdAnswer } : {}),
                    ...(fourthAnswer !== undefined && fourthAnswer !== null ? { "questions.$.fourthAnswer": fourthAnswer } : {}),
                    "questions.$.isCorrect": isCorrect,
                    "questions.$.point": isCorrect ? question.questionPoints : 0,
                    ...(stepPicture ? { "questions.$.stepPicture": stepPicture } : {})
                }
            }
        );

        if (updateResult.matchedCount === 0) {
            // 2. If it does not exist, push it, ensuring we don't create duplicates (using $ne check)
            await answerModel.updateOne(
                {
                    _id: findAnswer._id,
                    "questions.question": { $ne: questionID }
                },
                {
                    $push: {
                        questions: {
                            question: questionID,
                            firstAnswer: (answerToSave !== undefined && answerToSave !== null && answerToSave !== '') ? answerToSave : undefined,
                            secondAnswer: (secondAnswer !== undefined && secondAnswer !== null && secondAnswer !== '') ? secondAnswer : undefined,
                            thirdAnswer: (thirdAnswer !== undefined && thirdAnswer !== null && thirdAnswer !== '') ? thirdAnswer : undefined,
                            fourthAnswer: (fourthAnswer !== undefined && fourthAnswer !== null && fourthAnswer !== '') ? fourthAnswer : undefined,
                            attempts: 1,
                            isCorrect: isCorrect,
                            point: isCorrect ? question.questionPoints : 0,
                            ...(stepPicture ? { stepPicture } : {})
                        }
                    }
                }
            );
        }

        // Fetch the updated document to calculate and save questionsNumber correctly
        const updatedAnswer = await answerModel.findById(findAnswer._id);
        updatedAnswer.questionsNumber = updatedAnswer.questions.length;
        await updatedAnswer.save();

        res.status(200).json({
            message: "success",
            isCorrect: isCorrect,
            answer: findAnswer.questions[questionIndex > -1 ? questionIndex : findAnswer.questions.length - 1]
        });

    } catch (error) {
        console.error('=== checkAssinmentAnswer ERROR ===');
        console.error('Error details:', error.message);
        console.error('Stack trace:', error.stack);
        if (req.file) {
            fs.unlinkSync(req.file.path);
        }
        res.status(500).json({ message: "Error saving answer", error: error.message });
    }
};

const getAssignmentAnswer = async (req, res) => {
    try {
        const { studentID, assignmentID } = req.params;

        // Find the student's answers for this assignment
        const answers = await answerModel.findOne({
            solveBy: studentID,
            assignment: assignmentID
        }).populate({
            path: 'assignment',
            select: 'title totalPoints questions'
        });

        if (!answers) {
            return res.status(404).json({ message: "the student closed the assignment before completing it" });
        }

        // Get all questions with their details
        const questionIds = answers.questions.map(q => q.question);

        const questions = await questionModel.find({
            _id: { $in: questionIds }
        });

        // Deduplicate answers.questions by question ID, keeping the latest attempt/entry
        const uniqueQuestionsMap = new Map();
        answers.questions.forEach(q => {
            if (q.question) {
                uniqueQuestionsMap.set(q.question.toString(), q);
            }
        });
        const uniqueQuestions = Array.from(uniqueQuestionsMap.values());

        // Build the report with question details
        const report = {
            questions: uniqueQuestions.map(studentAnswer => {
                const question = questions.find(q => q._id.toString() === studentAnswer.question.toString());

                // FIX: Check for undefined/null/empty string properly - empty string means "no answer"
                const hasFirstAnswer = studentAnswer.firstAnswer !== undefined && studentAnswer.firstAnswer !== null && studentAnswer.firstAnswer !== '';
                const hasSecondAnswer = studentAnswer.secondAnswer !== undefined && studentAnswer.secondAnswer !== null && studentAnswer.secondAnswer !== '';

                return {
                    _id: studentAnswer._id,
                    question: question?.question || '',
                    questionPic: question?.questionPic || null,
                    firstAnswer: studentAnswer.firstAnswer || '',
                    secondAnswer: studentAnswer.secondAnswer || '',
                    stepsPic: studentAnswer.stepPicture?.secure_url || null,
                    isCorrect: studentAnswer.isCorrect || false,
                    notAnswer: !hasFirstAnswer && !hasSecondAnswer,
                    questionPoints: question?.questionPoints || 0,
                    point: studentAnswer.point || 0
                };
            })
        };

        res.json({
            message: "success",
            answers: {
                assignment: answers.assignment,
                time: answers.time || "0:00",
                total: answers.total || 0,
                questionsNumber: uniqueQuestions.length
            },
            report
        });

    } catch (error) {
        console.error('=== getAssignmentAnswer ERROR ===');
        console.error('Error details:', error.message);
        console.error('Stack trace:', error.stack);
        res.status(500).json({
            message: "An error occurred while fetching assignment answers.",
            error: error.message
        });
    }
};

const getStudentOwnReport = async (req, res) => {
    try {
        const { assignmentID } = req.params;
        const studentID = req.userData._id; // Get student ID from auth token

        // Find the student's answers for this assignment
        const answers = await answerModel.findOne({
            solveBy: studentID,
            assignment: assignmentID
        }).populate({
            path: 'assignment',
            select: 'title totalPoints questions'
        });

        if (!answers) {
            return res.status(404).json({ message: "the student closed the assignment before completing it" });
        }

        // Get all questions with their details
        const questions = await questionModel.find({
            _id: { $in: answers.questions.map(q => q.question) }
        });

        // Deduplicate answers.questions by question ID, keeping the latest attempt/entry
        const uniqueQuestionsMap = new Map();
        answers.questions.forEach(q => {
            if (q.question) {
                uniqueQuestionsMap.set(q.question.toString(), q);
            }
        });
        const uniqueQuestions = Array.from(uniqueQuestionsMap.values());

        // Build the report with question details
        const report = {
            questions: uniqueQuestions.map(studentAnswer => {
                const question = questions.find(q => q._id.toString() === studentAnswer.question.toString());

                // FIX: Check for undefined/null/empty string properly - empty string means "no answer"
                const hasFirstAnswer = studentAnswer.firstAnswer !== undefined && studentAnswer.firstAnswer !== null && studentAnswer.firstAnswer !== '';
                const hasSecondAnswer = studentAnswer.secondAnswer !== undefined && studentAnswer.secondAnswer !== null && studentAnswer.secondAnswer !== '';

                return {
                    _id: studentAnswer._id,
                    question: question?.question || '',
                    questionPic: question?.questionPic || null,
                    firstAnswer: studentAnswer.firstAnswer || '',
                    secondAnswer: studentAnswer.secondAnswer || '',
                    stepsPic: studentAnswer.stepPicture?.secure_url || null,
                    isCorrect: studentAnswer.isCorrect || false,
                    notAnswer: !hasFirstAnswer && !hasSecondAnswer,
                    questionPoints: question?.questionPoints || 0,
                    point: studentAnswer.point || 0
                };
            })
        };

        res.json({
            message: "success",
            answers: {
                assignment: answers.assignment,
                time: answers.time || "0:00",
                total: answers.total || 0,
                questionsNumber: uniqueQuestions.length
            },
            report
        });

    } catch (error) {
        res.status(500).json({
            message: "An error occurred while fetching your assignment report.",
            error: error.message
        });
    }
};

// Get all attempts for a student on an assignment
const getAllAttempts = async (req, res) => {
    try {
        const { assignmentID } = req.params;
        const studentID = req.userData._id;

        // Find all answer documents for this student and assignment
        const allAttempts = await answerModel.find({
            solveBy: studentID,
            assignment: assignmentID
        }).sort({ attemptNumber: 1 }).select('attemptNumber total time completedAt createdAt');

        // Get assignment details for context
        const assignment = await assignmentModel.findById(assignmentID).select('title totalPoints attemptsNumber students');
        const studentRecord = assignment.students?.find(s => String(s.solveBy) === String(studentID));
        const currentAttemptNumber = studentRecord?.attempts || 0;

        // Calculate statistics
        const completedAttempts = allAttempts.filter(a => a.completedAt);
        const scores = completedAttempts.map(a => a.total || 0);
        const bestScore = scores.length > 0 ? Math.max(...scores) : 0;
        const averageScore = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;

        res.json({
            message: "success",
            attempts: allAttempts,
            statistics: {
                totalAttempts: allAttempts.length,
                completedAttempts: completedAttempts.length,
                currentAttempt: currentAttemptNumber,
                remainingAttempts: Math.max(0, assignment.attemptsNumber - currentAttemptNumber),
                maxAttempts: assignment.attemptsNumber,
                bestScore: bestScore,
                averageScore: Math.round(averageScore * 100) / 100,
                totalPossiblePoints: assignment.totalPoints
            }
        });

    } catch (error) {
        console.error('getAllAttempts error:', error);
        res.status(500).json({ message: error.message });
    }
};

// Reset/decrement student attempt count when retrying after a glitch or lockout
const resetGlitchAttempt = async (req, res) => {
    try {
        const { assignmentID } = req.params;
        const studentID = req.userData._id;

        const assignment = await assignmentModel.findById(assignmentID);
        if (!assignment) {
            return res.status(440).json({ message: "Assignment not found" });
        }

        const studentIndex = assignment.students?.findIndex(s => String(s.solveBy) === String(studentID));
        if (studentIndex !== -1 && studentIndex !== undefined) {
            const currentAttempts = assignment.students[studentIndex].attempts || 0;
            // Decrement attempt counter so student can attempt again (minimum 0)
            const newAttempts = Math.max(0, currentAttempts - 1);
            assignment.students[studentIndex].attempts = newAttempts;
            await assignment.save();

            return res.json({
                message: "success",
                attempts: newAttempts,
                previousAttempts: currentAttempts
            });
        }

        return res.json({ message: "success", note: "Student record not found in assignment" });
    } catch (error) {
        console.error('resetGlitchAttempt error:', error);
        return res.status(500).json({ message: error.message });
    }
};

module.exports = { checkAssinmentAnswer, getAssignmentAnswer, getResult, getStudentOwnReport, getAllAttempts, resetGlitchAttempt }