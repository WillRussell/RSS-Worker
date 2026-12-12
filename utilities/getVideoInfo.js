const { execFile } = require('child_process');
const { promisify } = require('util');
const { formatDuration } = require('./formatDuration');
const { logBright, logInfo } = require('../logging');

const execFileAsync = promisify(execFile);

module.exports.getVideoInfo = async (url) => {
  logBright('\nFetching video info...');

  // Native JSON omits unavailable fields instead of rendering bare NA values.
  const { stdout } = await execFileAsync(
    'yt-dlp',
    ['--skip-download', '--no-playlist', '--dump-single-json', '--', url],
    { maxBuffer: 5 * 1024 * 1024 }
  );
  const info = JSON.parse(stdout);
  const uploadDate = String(info.upload_date || '');
  const result = {
    id: String(info.id || 'Unknown'),
    uploader: info.uploader || 'Unknown',
    title: info.title || 'Untitled episode',
    upload_date: /^\d{8}$/.test(uploadDate)
      ? `${uploadDate.slice(4, 6)}-${uploadDate.slice(6, 8)}-${uploadDate.slice(0, 4)}`
      : 'Unknown',
    duration: info.duration_string || formatDuration(info.duration) || 'Unknown',
  };

  logInfo('Channel Name', result.uploader);
  logInfo('Video Title', result.title);
  logInfo('Video ID', result.id);
  logInfo('Upload Date', result.upload_date);
  logInfo('Duration', result.duration);

  return result;
};
