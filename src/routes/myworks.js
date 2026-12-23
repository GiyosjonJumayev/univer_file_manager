'use strict';
/** «Mening ishlarim» — o'qituvchining o'zi yuklagan va bajargan barcha ishlari bir joyda */
const express = require('express');
const perms = require('../lib/perms');
const { wrap } = require('../middleware');
const { teacherPage } = require('./teachers');

const r = express.Router();

r.get('/mening-ishlarim', wrap(async (req, res) => {
  if (!perms.hasOwnWork(req.user)) return res.redirect('/kuzatuv');
  await teacherPage(req, res, req.user, { own: true });
}));

module.exports = r;
