import type { RequestHandler } from 'express';
// Bound raw-body buffers before body-parser, including unauthenticated traffic.
export function uploadBudget(pattern: RegExp): RequestHandler {
  let active = 0;
  return (req, res, next) => {
    if (req.method !== 'POST' || !pattern.test(req.url)) return next();
    if (active >= 12) {
      res
        .status(429)
        .set('Retry-After', '1')
        .json({
          statusCode: 429,
          code: 'UPLOAD_BUSY',
          message: 'Upload capacity reached',
        });
      return;
    }
    if (Number(req.headers['content-length']) > 5242880) {
      res
        .status(413)
        .json({
          statusCode: 413,
          code: 'PHOTO_TOO_LARGE',
          message: 'Photo exceeds 5 MiB',
        });
      return;
    }
    active++;
    const timer = setTimeout(() => {
      req.destroy();
      res.destroy();
    }, 30000);
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        active--;
      }
    };
    res.once('finish', finish);
    res.once('close', finish);
    next();
  };
}
