"use strict";

const multer = require("multer");

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_FILES = 3;

// documentType + consentVersion +
// consentSha256 + consentConfirmed.
const MAX_FIELDS = 4;

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: MAX_FILES,
        fields: MAX_FIELDS,
        parts: MAX_FILES + MAX_FIELDS + 1,
        fieldSize: 4096,
        fieldNameSize: 64,
    },
});

const identityDocumentUpload =
    upload.array("documents", MAX_FILES);

function identityUploadErrorHandler(
    error, req, res, next
) {
    if (!(error instanceof multer.MulterError)) {
        return next(error);
    }

    const messages = {
        LIMIT_FILE_SIZE:
            "Размер каждого файла не должен превышать 5 МБ.",
        LIMIT_FILE_COUNT:
            "Можно приложить не более трёх документов.",
        LIMIT_FIELD_COUNT:
            "Передано слишком много полей заявки.",
        LIMIT_PART_COUNT:
            "Некорректное количество частей заявки.",
        LIMIT_FIELD_VALUE:
            "Превышен допустимый размер поля заявки.",
        LIMIT_FIELD_KEY:
            "Некорректное название поля заявки.",
        LIMIT_UNEXPECTED_FILE:
            "Недопустимое поле или количество документов.",
    };

    return res.status(
        error.code === "LIMIT_FILE_SIZE" ? 413 : 400
    ).json({
        success: false,
        code: error.code,
        message:
            messages[error.code] ||
            "Некорректный запрос загрузки документов.",
    });
}

module.exports = {
    MAX_FILE_SIZE,
    MAX_FILES,
    MAX_FIELDS,
    identityDocumentUpload,
    identityUploadErrorHandler,
};
