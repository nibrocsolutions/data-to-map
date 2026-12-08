# Tourframe

Paste a list of shows and Tourframe draws them, in order, across a map of the United States. Play the route, then save an H.264 MP4 or a PNG poster sized for a post: 16:9, square, or 9:16.

The site is static. A Raspberry Pi only has to serve the files. The phone or laptop you open it on does the drawing, so an iPhone on Safari or Chrome can export the video.

## Run it on a Raspberry Pi

Use 64-bit Raspberry Pi OS when you can. A 32-bit system works too; the image is built on the Pi and picks the matching build.

```bash
sudo apt update
sudo apt install -y git docker.io docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in so the docker group applies, then:

```bash
git clone https://github.com/nibrocsolutions/data-to-map.git
cd data-to-map
docker compose up -d --build
```

Open `http://<the-pi>:8080`. On the same network, `hostname -I` prints the address. `http://raspberrypi.local:8080` often works as well.

The container listens on port 80 inside and publishes **8080** on the Pi. Change the left-hand port in `docker-compose.yml` if you want a different one. `restart: unless-stopped` brings it back after a reboot.

To update after a new clone or pull:

```bash
docker compose up -d --build
```

Older Pi OS images ship the `docker-compose` command (with a hyphen) instead of `docker compose`. Both read the same file.

## Run it without Docker

From this folder:

```bash
python3 -m http.server 8080
```

Then open `http://127.0.0.1:8080`. The page is a set of static files, so any simple web server will do.

## Make a map

1. Type the artist. Leave the subtitle blank and Tourframe uses the year in the dates, such as “2026 U.S. Tour”.
2. Paste one show per line, or import a `.csv`, `.txt`, or `.json` file.

```
date,city,state,venue
2026-04-02, St. Augustine, FL, St. Augustine Amphitheatre
2026-09-18, Denver, CO, Ball Arena
```

Dates can be `2026-04-02`, `4/2/2026`, or `Apr 2 2026`. A spreadsheet paste (tabs) works. Pipes are useful when the city has a comma:

```
2026-07-31 | Bethel, NY | Bethel Woods
```

Nights in the same city fold into one stop. The route then moves on in date order.

If a town isn’t in the city list, add coordinates:

```
2026-08-01, Bethel, NY, Bethel Woods, 41.7009, -74.8698
```

Cities that need a state, such as Portland or Charleston, are called out under the list instead of being guessed.

**Billy Strings sample** loads his published 2026 U.S. dates so you can see a full route immediately. Treat it as a demo and replace it with the dates you actually want to post.

Choose a frame (16:9, square, or 9:16), a length (8–15 seconds is a good post), and a color. Play draws the route. The scrubber parks on any frame. **Save poster** downloads that frame as a PNG. **Save video** builds a 1080p H.264 MP4. On an iPhone, **Share video** opens the share sheet.

Video export uses the browser’s encoder (WebCodecs). Current Chrome and Safari can do it. If a browser can’t, the poster still saves. Nothing you type is uploaded.

Your last list is kept in this browser only.

## What’s in the box

State outlines are from the U.S. Census Bureau via [us-atlas](https://github.com/topojson/us-atlas) (ISC). City coordinates include [GeoNames](https://www.geonames.org/) cities with population over 1,000, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Fonts are Instrument Serif and Outfit, under the SIL Open Font License (`fonts/OFL-*.txt`). Map drawing uses d3-geo. The MP4 file is assembled with mp4-muxer (MIT). See `js/vendor/`.

`npm run bake` rebuilds `data/states.json` and `data/cities.json`. You don’t need Node, or a network, to run the site.
