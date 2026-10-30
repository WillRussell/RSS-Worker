require('dotenv').config();

const { getVideoInfo } = require('../utilities/getVideoInfo');
const { downloadVideo } = require('../utilities/downloadVideo');
const { removeDownloads } = require('../utilities/removeDownloads');
const { uploadPodcast } = require('../utilities/uploadPodcast');
const { updateRss } = require('../utilities/updateRss');
const { generateXml } = require('../utilities/generateXml');
const { findMrLink } = require('./find-mr-link');

const { logBright, logInfo, banner } = require('../logging');

banner();

const channelName = process.env['CHANNEL_NAME'];

const getVideoId = (urlStr) => {
  try {
    const url = new URL(urlStr);
    return (
      url.searchParams.get('v') ||
      url.pathname.split('/').filter(Boolean).pop()
    );
  } catch (error) {
    return undefined;
  }
};

async function getMrLive() {
  logBright('\nSearching for last MR Live...');

  const targetUrl = await findMrLink(channelName);

  logInfo('\nTarget URL', `${targetUrl}`);

  let videoInfo;

  try {
    videoInfo = await getVideoInfo(targetUrl);
  } catch (error) {
    videoInfo = {
      id: getVideoId(targetUrl) || 'Unknown',
      upload_date: 'Unknown',
      duration: 'Unknown',
    };
    logInfo('Video metadata unavailable', 'continuing with fallback values');
  }

  await downloadVideo(targetUrl);
  await uploadPodcast(videoInfo);
  await removeDownloads();
  await generateXml();
  await updateRss();

  return targetUrl;
}

getMrLive().catch(console.error);

