require('dotenv').config();

const fs = require('fs');
const glob = require('glob');
const crypto = require('crypto');
const pathModule = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { get } = require('lodash');
const { formatDuration } = require('./formatDuration');

const execFileAsync = promisify(execFile);

const AWS = require('aws-sdk');
const chalk = require('chalk');
const bytes = require('bytes');
const bucketName = process.env['BUCKET_NAME'];
const accessKeyId = process.env['ACCESS_KEY_ID'];
const secretAccessKey = process.env['SECRET_ACCESS_KEY_ID'];

const AUDIO_CONTENT_TYPES = {
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
};

const { encodeStr } = require('../helpers');
const { logBright, logInfo } = require('../logging');

const s3 = new AWS.S3({
  accessKeyId: accessKeyId,
  secretAccessKey: secretAccessKey,
});

const findLastDownload = () => {
  return new Promise((resolve, reject) => {
    glob('./downloads/**/*', { nodir: true }, (err, files) => {
      if (err) return reject(err);

      let cTime = null;
      let path = null;

      files.forEach((file) => {
        const stats = fs.statSync(file);
        const createdAt = stats.ctime;
        if (createdAt > cTime) {
          cTime = createdAt;
          path = file;
        }
      });

      if (!path) return reject(new Error('No downloaded audio file found.'));

      const parsedPath = pathModule.parse(path);
      const episodeTitle = parsedPath.name.replace(/[|｜]/g, '-');
      const extension = parsedPath.ext.toLowerCase();
      const contentType = AUDIO_CONTENT_TYPES[extension] || 'application/octet-stream';

      resolve({ episodeTitle, path, cTime, extension, contentType });
    });
  });
};

module.exports.uploadPodcast = async (podcastInfo) => {
  const podcast = await findLastDownload();

  const uploadKey = get(podcast, 'episodeTitle');
  const filePath = get(podcast, 'path');
  const createdAt = get(podcast, 'cTime');
  const extension = get(podcast, 'extension');
  const contentType = get(podcast, 'contentType');

  const file = fs.readFileSync(filePath);

  const episodeTitleEncoded = encodeStr(uploadKey);
  const createdAtEncoded = encodeStr(createdAt.toString());

  const uuid = crypto.randomBytes(16).toString('hex');

  const video_id = get(podcastInfo, 'id') || 'Unknown';
  const upload_date = get(podcastInfo, 'upload_date') || 'Unknown';
  const metadataDuration = get(podcastInfo, 'duration');
  const hasMetadataDuration =
    Boolean(metadataDuration) && !['Unknown', 'NA'].includes(metadataDuration);

  // Measure the file itself: SponsorBlock cuts make it shorter than the
  // source video, so the metadata duration is only a fallback.
  let duration;
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    duration = formatDuration(stdout.trim());
    if (!duration) throw new Error('Unable to determine downloaded audio duration.');
    logInfo('Duration (from downloaded audio)', duration);
  } catch (error) {
    if (!hasMetadataDuration) throw error;
    duration = metadataDuration;
    logInfo('Duration (audio probe failed, using video metadata)', duration);
  }

  const videoIdEncoded = encodeStr(video_id);
  const uploadDateEncoded = encodeStr(upload_date);
  const durationEncoded = encodeStr(duration);

  const params = {
    Key: `${uuid}${extension}`,
    Bucket: bucketName,
    Body: file,
    ContentType: contentType,
    ACL: 'public-read',
    Metadata: {
      uuid: uuid,
      created: createdAtEncoded.join(' '),
      title: episodeTitleEncoded.join(' '),
      video_id: videoIdEncoded.join(' '),
      upload_date: uploadDateEncoded.join(' '),
      duration: durationEncoded.join(' '),
    },
  };

  logBright('\nStarting S3 bucket upload...');

  const uploadPromise = new Promise((resolve, reject) => {
    const managedUpload = s3.upload(params);

    managedUpload.on('httpUploadProgress', (progress) => {
      const pct = Math.round((progress.loaded / progress.total) * 100);
      const width = 20;
      const filled = Math.round((pct / 100) * width);
      const bar =
        chalk.bold.blueBright('█'.repeat(filled)) +
        chalk.blackBright('░'.repeat(width - filled));
      const uploaded = chalk.blackBright(bytes(progress.loaded));
      const total = chalk.blackBright(bytes(progress.total));
      process.stdout.write(
        `\r${chalk.bold.blueBright('Uploading')}  ${chalk.white('[' + bar + ']')}  ${chalk.bold.white(pct + '%')}  ${uploaded} / ${total}   `,
      );
    });

    managedUpload.send((err, data) => {
      process.stdout.write('\n\n');
      if (err) return reject(err);
      Object.entries(data)
        .filter(([key]) => key !== 'Location')
        .forEach(([key, value]) => {
          logInfo(key, value);
        });
      resolve(data);
    });
  });

  return await uploadPromise;
};
