const answerModel = require('../../../../DB/models/answer.model');
const assignmentModel = require('../../../../DB/models/assignment.model');
const classModel = require('../../../../DB/models/class.model');
const userModel = require('../../../../DB/models/user.model');
const handle = require('../../../middleware/handle');
const { shuffleAndBalanceMCQ } = require('../../../services/mcqShuffle.service');
const { removeAnswers } = require('../../../services/removeAnswers');
const {
  PAGE_SIZE,
  contains,
  createAccount,
  pageCount,
  schoolOf,
  skipFor,
  studentsOf,
  updateAccount,
} = require('../../../services/schoolAccounts');

/** The students of a school or teacher, and what a student sees of the own homework. */

const NOT_FOUND = { message: 'This student is not found' };
const NO_SCHOOL = {
  message:
    'Your account is not linked to any school. Please contact your school administrator to link your account before creating students.',
};

/** One page of students in the way the pages expect it. `all` skips the pages. */
const sendPage = async (req, res, { isAll = false, size = PAGE_SIZE } = {}) => {
  const query = await studentsOf(req.userData);
  const list = userModel
    .find(query)
    .select('userName email class')
    .populate({ path: 'class', select: 'class' });
  if (!isAll) list.skip(skipFor(req.params.pageNumber, size)).limit(size);
  const [allStudent, numberOfStudent] = await Promise.all([
    list,
    userModel.countDocuments(query),
  ]);
  res.json({
    message: 'success',
    allStudent,
    numberOfStudent,
    totalPage: isAll ? 1 : pageCount(numberOfStudent, size),
  });
};

const getStudent = handle(async (req, res) => {
  if (!schoolOf(req.userData)) {
    return res.json({ message: 'Your account is not linked to any school.' });
  }
  if (!(await userModel.exists(await studentsOf(req.userData)))) {
    return res.json({ message: 'There is no any student yet.' });
  }
  const { all, limit } = req.query;
  return sendPage(req, res, {
    isAll: all === 'true' || limit === 'all' || req.params.pageNumber === 'all',
    size: Number.parseInt(limit, 10) || PAGE_SIZE,
  });
});

/** The form; a class counts only if it belongs to the same school. */
const ownClassOnly = async (req) => {
  const { class: classId, ...form } = req.body;
  if (!classId) return form;
  const isOwn = await classModel.exists({ _id: classId, school: schoolOf(req.userData) });
  return isOwn ? req.body : form;
};

const addStudent = handle(async (req, res) => {
  const { userData } = req;
  const school = schoolOf(userData);
  if (!school) return res.json(NO_SCHOOL);
  const { userName } = req.body;
  if (await userModel.exists({ userName, role: 'Student', createdBy: school })) {
    return res.json({ message: 'This student name is already registered' });
  }

  const isTeacher = userData.role === 'Teacher';
  if (isTeacher && userData.maxStudents > 0) {
    const count = await userModel.countDocuments(await studentsOf(userData));
    if (count >= userData.maxStudents) {
      return res.json({
        message: `You have reached your limit of ${userData.maxStudents} students.`,
      });
    }
  }

  await createAccount('Student', await ownClassOnly(req), {
    createdBy: school,
    ...(isTeacher && { teacher: userData._id }),
  });
  return sendPage(req, res);
});

const updateStudent = handle(async (req, res) => {
  const updated = await updateAccount(
    'Student',
    req.params.studentID,
    await studentsOf(req.userData),
    await ownClassOnly(req),
  );
  if (!updated) return res.json(NOT_FOUND);
  return sendPage(req, res);
});

const deleteStudent = handle(async (req, res) => {
  const student = await userModel.findOneAndDelete({
    $and: [{ _id: req.params.studentID }, await studentsOf(req.userData)],
  });
  if (!student) return res.json(NOT_FOUND);
  await removeAnswers({ solveBy: student._id });
  return sendPage(req, res);
});

const removeStudentFromClass = handle(async (req, res) => {
  const { studentID, classID } = req.params;
  const student = await userModel.findOneAndUpdate(
    { $and: [{ _id: studentID }, await studentsOf(req.userData)] },
    { $unset: { class: 1 } },
  );
  if (!student) return res.json(NOT_FOUND);
  const allStudent = await userModel.find({ class: classID, role: 'Student' }).select('userName');
  return res.json({ message: 'success', allStudent });
});

const search = handle(async (req, res) => {
  const allStudent = await userModel
    .find({
      $and: [{ userName: contains(req.params.searchKey) }, await studentsOf(req.userData)],
    })
    .select('userName email class')
    .populate({ path: 'class', select: 'class' });
  if (allStudent.length === 0) {
    return res.json({ message: 'There are no student available with this name' });
  }
  return res.json({ message: 'success', allStudent });
});

const getClass = async (req, res) => {
    try {
        const studentID = req.userData._id
        const findStudent = await userModel.findById(studentID).select('class classList teacher teacherList').populate([
            {
                path: 'class',
                select: 'class teachers',
                populate: {
                    path: 'teachers',
                    select: 'userName subject',
                    populate: {
                        path: 'subject',
                        select: 'schoolSubjectName',
                    }
                }
            },
            {
                path: 'teacher',
                select: 'userName subject',
                populate: {
                    path: 'subject',
                    select: 'schoolSubjectName'
                }
            },
            {
                path: 'teacherList',
                select: 'userName subject',
                populate: {
                    path: 'subject',
                    select: 'schoolSubjectName'
                }
            }
        ])
        if (findStudent) {
            const teachersList = [...(findStudent.class?.teachers || [])];
            if (findStudent.teacher && !teachersList.some(t => (t._id || t).toString() === (findStudent.teacher._id || findStudent.teacher).toString())) {
                teachersList.push(findStudent.teacher);
            }
            if (findStudent.teacherList && Array.isArray(findStudent.teacherList)) {
                findStudent.teacherList.forEach(t => {
                    if (t && !teachersList.some(existing => (existing._id || existing).toString() === (t._id || t).toString())) {
                        teachersList.push(t);
                    }
                });
            }

            const studentDataObj = findStudent.toObject ? findStudent.toObject() : { ...findStudent };
            if (studentDataObj.class) {
                studentDataObj.class.teachers = teachersList;
            }
            res.json({ message: 'success', studentData: studentDataObj })
        } else {
            res.json({ message: 'There are no student available with this id' })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const getAssignment = async (req, res) => {
    try {
        const studentID = req.userData._id
        const { teacherID } = req.params
        const findStudent = await userModel.findById(studentID).select('class')
        if (findStudent) {
            const getAssignment = await assignmentModel.find({ createdBy: teacherID }).select('-questions').sort({ _id: -1 })
            if (getAssignment.length > 0) {
                const allAssignment = []
                for (let index = 0; index < getAssignment.length; index++) {
                    const element = getAssignment[index];
                    if (element.classes.includes(findStudent.class)) {
                        // Check if this student has a completed answer for this assignment
                        const completedAnswer = await answerModel.findOne({
                            solveBy: studentID,
                            assignment: element._id,
                            total: { $exists: true, $ne: null }
                        }).select('total questionsNumber').lean()

                        const assignmentObj = element.toObject()
                        assignmentObj.isCompleted = !!completedAnswer
                        if (completedAnswer) {
                            assignmentObj.resultScore = completedAnswer.total
                            assignmentObj.resultTotal = completedAnswer.questionsNumber
                        }
                        allAssignment.push(assignmentObj)
                    }
                }
                res.json({ message: 'success', allAssignment })
            } else {
                res.json({ message: 'There are no assignment available now' })
            }
        } else {
            res.json({ message: 'There are no student available with this id' })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}

const sanitizeAssignmentQuestions = (assignmentObj) => {
    if (assignmentObj && Array.isArray(assignmentObj.questions)) {
        assignmentObj.questions = shuffleAndBalanceMCQ(assignmentObj.questions, { sanitize: true });
    }
    return assignmentObj;
};

const getAssignmentDetails = async (req, res) => {
    try {
        const { assignmentID } = req.params
        const studentID = req.userData._id
        let assignment = await assignmentModel.findById(assignmentID).select('-classes -createdBy').populate({ path: 'questions', select: '-questionPicID -wrongAnswerID -chapter' })
        if (assignment) {
            const findStudent = assignment.students?.find(e => String(e.solveBy) === String(studentID))
            if (findStudent) {
                if (findStudent.attempts >= assignment.attemptsNumber) {
                    res.json({ message: "Oops!!You can't open this assignment, your number of attempts has expired." })
                } else {
                    const findIndex = assignment.students?.findIndex(object => String(object.solveBy) === String(studentID))
                    const currentAttemptNumber = findStudent.attempts + 1
                    assignment.students[findIndex].attempts = currentAttemptNumber
                    await assignment.save()
                    
                    // Find answer for current attempt (not previous attempts)
                    const findAnswer = await answerModel.findOne({ 
                        solveBy: studentID, 
                        assignment: assignmentID,
                        attemptNumber: currentAttemptNumber
                    }).select('questions')
                    
                    assignment = assignment.toObject();
                    assignment = sanitizeAssignmentQuestions(assignment);
                    
                    // Include attempt information in response
                    assignment.currentAttempt = currentAttemptNumber;
                    assignment.totalAttempts = assignment.attemptsNumber;
                    assignment.remainingAttempts = assignment.attemptsNumber - currentAttemptNumber;
                    
                    // Only pre-fill answers if this attempt already has saved answers
                    if (findAnswer) {
                        assignment.questions.forEach(question => {
                            const answerObj = findAnswer?.questions.find(e => e.question.toString() === question._id.toString());
                            if (answerObj && answerObj.firstAnswer !== undefined) {
                                question.questionAnswer = answerObj.firstAnswer;
                            }
                        });
                    }
                    
                    res.json({ message: "success", assignment })
                }
            } else {
                const newStudent = {}
                newStudent.attempts = 1
                newStudent.solveBy = studentID
                assignment.students.push(newStudent)
                await assignment.save()
                
                assignment = assignment.toObject();
                assignment = sanitizeAssignmentQuestions(assignment);
                assignment.currentAttempt = 1;
                assignment.totalAttempts = assignment.attemptsNumber;
                assignment.remainingAttempts = assignment.attemptsNumber - 1;
                
                res.json({ message: "success", assignment })
            }
        } else {
            res.json({ message: "There is no any assignment yet." })
        }
    } catch (error) {
        res.status(502).json({ message: error.message })
    }
}


module.exports = { addStudent, getStudent, updateStudent, deleteStudent, removeStudentFromClass, search, getClass, getAssignment, getAssignmentDetails }