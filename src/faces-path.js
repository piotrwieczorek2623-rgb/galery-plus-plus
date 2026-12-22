'use strict';
const path = require('path');
exports.facePath = (dir, id) => path.join(dir, 'twarze', String(id % 100), id + '.jpg');
