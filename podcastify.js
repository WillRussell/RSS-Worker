const { getVideoInfo } = require('./utilities/getVideoInfo');
const { downloadVideo } = require('./utilities/downloadVideo');
const { uploadPodcast } = require('./utilities/uploadPodcast');
const { removeDownloads } = require('./utilities/removeDownloads');
const { updateRss } = require('./utilities/updateRss');
const { generateXml } = require('./utilities/generateXml');
const { parsePodcastifyArgs } = require('./utilities/parseCliArgs');

const { logBright, banner } = require('./logging');

banner();

async function run() {
  const { url, full } = parsePodcastifyArgs(process.argv.slice(2));

  const videoInfo = await getVideoInfo(url);
  await downloadVideo(url, { sponsorBlock: !full });
  await uploadPodcast(videoInfo);
  await removeDownloads(); // Delete 'downloads' directory
  await generateXml();
  await updateRss();

  logBright(
    '\nSuccess! Video transformed, stored, & exposed on the updated rss'
  );
}

run().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
