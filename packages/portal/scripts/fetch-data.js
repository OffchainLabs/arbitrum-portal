#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs');
const path = require('path');
const https = require('https');
/* eslint-enable @typescript-eslint/no-require-imports */

const BACKEND_ENDPOINT = 'https://portal-data.arbitrum.io';

// CI jobs that share one download set this, so each build uses the files on disk instead of
// fetching them again
const reuseExistingFiles = process.env.REUSE_PREBUILD_DATA === 'true';

const filesToFetch = [
  '__auto-generated-projects.json',
  '__auto-generated-categories.json',
  '__auto-generated-subcategories.json',
  '__auto-generated-orbitChains.json',
  '__auto-generated-stats.json',
  '__auto-generated-categories-to-subcategories.json',
  '__auto-generated-ecosystem-missions.json',
  '__auto-generated-chain-metrics.json',
];

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      let data = '';

      response.on('data', (chunk) => {
        data += chunk;
      });

      response.on('end', () => {
        try {
          const jsonData = JSON.parse(data);
          resolve(jsonData);
        } catch (error) {
          reject(new Error(`Failed to parse JSON from ${url}: ${error.message}`));
        }
      });
    });

    request.setTimeout(5000, () => {
      request.destroy(new Error(`Request timed out for ${url}`));
    });

    request.on('error', (error) => {
      reject(new Error(`Failed to fetch ${url}: ${error.message}`));
    });
  });
}

async function fetchDripProgram(publicDir) {
  const filename = '__auto-generated-drip-program.json';
  const url = 'https://api.merkl.xyz/v4/programs/drip';
  const filePath = path.join(publicDir, filename);

  if (reuseExistingFiles && fs.existsSync(filePath)) {
    console.log(`♻️ Reusing existing ${filename}`);
    return;
  }

  try {
    console.log(`📥 Fetching ${filename}...`);
    const data = await fetchJson(url);

    // Validate the response
    if (!Array.isArray(data.opportunities)) {
      throw new Error('drip program response does not contain opportunities array');
    }

    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    console.log(`✅ Saved ${filename}`);
  } catch (error) {
    console.error(`⚠️ Error fetching ${filename}:`, error.message);

    fs.writeFileSync(filePath, JSON.stringify({ opportunities: [] }, null, 2));
    console.warn(`⚠️ Saved empty fallback ${filename}`);
  }
}

async function fetchAllData() {
  console.log('🔄 Fetching data from', BACKEND_ENDPOINT);

  const publicDir = path.resolve(__dirname, '..', '..', 'app', 'public');

  // Ensure public directory exists
  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  const fetchPromises = filesToFetch.map(async (filename) => {
    const url = `${BACKEND_ENDPOINT}/${filename}`;
    const filePath = path.join(publicDir, filename);

    if (reuseExistingFiles && fs.existsSync(filePath)) {
      console.log(`♻️ Reusing existing ${filename}`);
      return;
    }

    try {
      console.log(`📥 Fetching ${filename}...`);
      const data = await fetchJson(url);

      // Write the JSON file
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
      console.log(`✅ Saved ${filename}`);
    } catch (error) {
      if (fs.existsSync(filePath)) {
        console.warn(`⚠️ Error fetching ${filename}:`, error.message);
        console.warn(`⚠️ Keeping existing local copy of ${filename}`);
        return;
      }

      console.error(`❌ Error fetching ${filename}:`, error.message);
      process.exit(1);
    }
  });
  await Promise.all([...fetchPromises, fetchDripProgram(publicDir)]);

  console.log('🎉 All data fetched successfully!');
}

// Run the script
fetchAllData().catch((error) => {
  console.error('❌ Script failed:', error.message);
  process.exit(1);
});
