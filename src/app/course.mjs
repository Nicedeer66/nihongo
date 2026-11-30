// 这次打包的是哪门课。__COURSE__ 由 tools/build.mjs 在打包时填入（ja 或 en）。
import { getCourse } from '../shared/course.mjs';

export const course = getCourse(__COURSE__);
export const LANG = course.lang;
