import { existsSync, statSync } from 'node:fs';
/** @param {string} src A path on the site, such as /newsletter/office.jpg */
export const pictureIsReady = (src) => existsSync(`./public${src}`) && statSync(`./public${src}`).size <= 300000;
