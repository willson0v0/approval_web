"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.historyRouter = void 0;
const express_1 = require("express");
const middleware_1 = require("../middleware");
const db_1 = require("../db");
exports.historyRouter = (0, express_1.Router)();
exports.historyRouter.get('/history', middleware_1.requireAuth, (req, res) => {
    const { status, from, to, page } = req.query;
    const pageNum = Math.max(1, parseInt(page ?? '1', 10));
    const pageSize = 100;
    const offset = (pageNum - 1) * pageSize;
    let db;
    try {
        db = (0, db_1.openReadonly)();
        let query = 'SELECT * FROM tasks WHERE 1=1';
        const params = [];
        const VALID_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED', 'DONE', 'FAILED', 'TIMEOUT', 'EXPIRED']);
        if (status) {
            const s = status.toUpperCase();
            if (!VALID_STATUSES.has(s)) {
                res.status(400).json({ error: 'Invalid status value' });
                return;
            }
            query += ' AND status = ?';
            params.push(s);
        }
        if (from) {
            const fromMs = new Date(from).getTime();
            if (!isNaN(fromMs)) {
                query += ' AND created_at >= ?';
                params.push(fromMs);
            }
        }
        if (to) {
            const toMs = new Date(to).getTime();
            if (!isNaN(toMs)) {
                query += ' AND created_at <= ?';
                params.push(toMs);
            }
        }
        const countRow = db.prepare(`SELECT COUNT(*) as cnt FROM (${query})`).get(...params);
        const total = countRow.cnt;
        query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
        params.push(pageSize, offset);
        const tasks = db.prepare(query).all(...params);
        res.json({
            tasks,
            pagination: {
                page: pageNum,
                pageSize,
                total,
                totalPages: Math.ceil(total / pageSize),
            },
        });
    }
    catch (err) {
        res.status(500).json({ error: String(err) });
    }
    finally {
        // @ts-ignore
        if (db)
            db.close();
    }
});
exports.historyRouter.get('/history/:taskId', middleware_1.requireAuth, (req, res) => {
    const { taskId } = req.params;
    let db;
    try {
        db = (0, db_1.openReadonly)();
        const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
        if (!task) {
            res.status(404).json({ error: 'Task not found' });
            return;
        }
        res.json(task);
    }
    catch (err) {
        res.status(500).json({ error: String(err) });
    }
    finally {
        // @ts-ignore
        if (db)
            db.close();
    }
});
