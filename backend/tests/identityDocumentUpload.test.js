"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { Readable } = require("node:stream");
const { Writable } = require("node:stream");

const {
    MAX_FILE_SIZE,
    identityDocumentUpload,
    identityUploadErrorHandler,
} = require("../middlewares/identityDocumentUpload");

const validFields = {
    documentType: "passport_rf",
    consentVersion: "1.0",
    consentSha256: "a".repeat(64),
    consentConfirmed: "true",
};

function createFile(
    size = 1024,
    filename = "test.pdf"
) {
    return {
        field: "documents",
        filename,
        type: "application/pdf",
        buffer: Buffer.alloc(size, 65),
    };
}

function multipart(fields, files) {
    const boundary = "CargoCampIdentityTestBoundary";
    const chunks = [];

    for (const [name, value] of Object.entries(fields)) {
        chunks.push(Buffer.from(
            `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="${name}"\r\n\r\n` +
            `${value}\r\n`
        ));
    }

    for (const file of files) {
        chunks.push(Buffer.from(
            `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\n` +
            `Content-Type: ${file.type}\r\n\r\n`
        ));

        chunks.push(file.buffer);
        chunks.push(Buffer.from("\r\n"));
    }

    chunks.push(Buffer.from(`--${boundary}--\r\n`));

    return {
        boundary,
        body: Buffer.concat(chunks),
    };
}

function runUpload(fields, files) {
    return new Promise((resolve, reject) => {
        const { boundary, body } =
            multipart(fields, files);

        const req = Readable.from([body]);

        req.method = "POST";
        req.url = "/";
        req.headers = {
            "content-type":
                `multipart/form-data; boundary=${boundary}`,
            "content-length": String(body.length),
        };

        const res = new Writable({
            write(chunk, encoding, callback) {
                callback();
            },
        });

        res.statusCode = 200;

        res.status = function (code) {
            this.statusCode = code;
            return this;
        };

        res.json = function (data) {
            resolve({
                status: this.statusCode,
                data,
            });

            return this;
        };

        identityDocumentUpload(req, res, (error) => {
            if (error) {
                return identityUploadErrorHandler(
                    error,
                    req,
                    res,
                    reject
                );
            }

            resolve({
                status: 200,
                data: {
                    fields: { ...req.body },
                    files: req.files,
                },
            });
        });
    });
}

test("Принимает PDF и все четыре поля согласия", async () => {
    const result = await runUpload(
        validFields,
        [createFile()]
    );

    assert.equal(result.status, 200);
    assert.deepEqual(result.data.fields, validFields);
    assert.equal(result.data.files.length, 1);
    assert.equal(result.data.files[0].size, 1024);
});

test("Принимает JPEG с полями согласия", async () => {
    const result = await runUpload(validFields, [{
        ...createFile(2048, "test.jpg"),
        type: "image/jpeg",
    }]);

    assert.equal(result.status, 200);
    assert.equal(result.data.files[0].size, 2048);
});

test("Принимает PNG с полями согласия", async () => {
    const result = await runUpload(validFields, [{
        ...createFile(1024, "test.png"),
        type: "image/png",
    }]);

    assert.equal(result.status, 200);
    assert.equal(result.data.files.length, 1);
});

test("Принимает три документа", async () => {
    const result = await runUpload(
        validFields,
        [
            createFile(1024, "one.pdf"),
            createFile(1024, "two.pdf"),
            createFile(1024, "three.pdf"),
        ]
    );

    assert.equal(result.status, 200);
    assert.equal(result.data.files.length, 3);
});

test("Отклоняет документ больше 5 МБ", async () => {
    const result = await runUpload(
        validFields,
        [createFile(MAX_FILE_SIZE + 1)]
    );

    assert.equal(result.status, 413);
    assert.equal(result.data.code, "LIMIT_FILE_SIZE");
});

test("Отклоняет четыре документа", async () => {
    const result = await runUpload(
        validFields,
        Array.from(
            { length: 4 },
            () => createFile()
        )
    );

    assert.equal(result.status, 400);
    assert.ok([
        "LIMIT_FILE_COUNT",
        "LIMIT_PART_COUNT",
        "LIMIT_UNEXPECTED_FILE",
    ].includes(result.data.code));
});

test("Лишнее текстовое поле не считается превышением размера файла", async () => {
    const result = await runUpload(
        {
            ...validFields,
            unexpectedField: "test",
        },
        [createFile()]
    );

    assert.equal(result.status, 400);
    assert.equal(result.data.code, "LIMIT_FIELD_COUNT");
});

test("Отклоняет неизвестное поле загрузки", async () => {
    const result = await runUpload(
        validFields,
        [{
            ...createFile(),
            field: "unexpected",
        }]
    );

    assert.equal(result.status, 400);
    assert.equal(
        result.data.code,
        "LIMIT_UNEXPECTED_FILE"
    );
});
