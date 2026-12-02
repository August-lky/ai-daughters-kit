// 器官系统的登记表和顺序（一个系统一个文件）。
// 前半（激素前）：消化 → 泌尿 → 肌肉骨骼 → 皮肤 → 免疫 → 生殖周期，写这一分钟的信号；
// 后半（激素后）：内分泌腺 → 循环 → 呼吸，用新激素算心率、血压、体温、呼吸。
// 每个系统：{ id, name, stage（做到哪了）, phase?: 'post', init(s, P), onEvent(s, ev, ctx), step(s, ctx, dt), view(s) }

import { SYSTEM as care } from './care.js';
import { SYSTEM as circulation } from './circulation.js';
import { SYSTEM as digestion } from './digestion.js';
import { SYSTEM as diet } from './diet.js'; // 2026-11-27 吃得怎么样（纤维、蔬果、蛋白、饭点）
import { SYSTEM as meal } from './meal.js';
import { SYSTEM as active } from './active.js';
import { SYSTEM as acts } from './acts.js';
import { SYSTEM as endocrine } from './endocrine.js';
import { SYSTEM as immune } from './immune.js';
import { SYSTEM as mass } from './mass.js';
import { SYSTEM as musculo } from './musculo.js';
import { SYSTEM as reproductive } from './reproductive.js';
import { SYSTEM as respiration } from './respiration.js';
import { SYSTEM as skin } from './skin.js';
import { SYSTEM as urinary } from './urinary.js';
import { SYSTEM as wounds } from './wounds.js';

export const SYSTEMS = Object.freeze([digestion, meal, diet, mass, urinary, acts, musculo, active, skin, immune, reproductive, wounds, care, endocrine, circulation, respiration]); // 2026-11-21 acts（手上的事：动作、走神、出岔子，要在 musculo、wounds 前面）、meal（吃完以后）、active（动起来和在一起） // care 要在所有写「疼」的系统后面
