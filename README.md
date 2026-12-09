# Data to Map

Paste places, dates, and numbers. Data to Map draws the route and colors the map by the total in each area: states on the United States map, counties on the North Carolina map. Four themes share those maps: a concert tour, a road trip, a season, and a trail. Play the route, then save an MP4 or a PNG poster sized for a post: 16:9, square, or 9:16.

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

Open `http://<the-pi>:8068`. On the same network, `hostname -I` prints the address. `http://raspberrypi.local:8068` often works as well.

The container listens on port 80 inside and publishes **8068** on the Pi. `restart: unless-stopped` brings it back after a reboot.

To update after a new clone or pull:

```bash
docker compose up -d --build
```

Older Pi OS images ship the `docker-compose` command (with a hyphen) instead of `docker compose`. Both read the same file.

## Run it without Docker

From this folder:

```bash
python3 -m http.server 8068
```

Then open `http://127.0.0.1:8068`. The page is a set of static files, so any simple web server will do.

## Make a map

1. Pick a map. United States colors each state. North Carolina colors each county, labels every county, and only keeps towns in the state. Name a few states or counties, such as New Hanover, Brunswick, and Pender, and the map draws only those.
2. Pick the data. **Both** draws cities and the state or county colors. **Cities** draws only the towns. **States** or **Counties** draws only those areas. A list can be towns, or just states and counties with a date and a number.
3. Pick a theme. Tour, Road trip, Season, and Trail change the labels, the sample, and the look.
4. Type the name. Leave the subtitle blank and the year plus the map is used, such as “2026 U.S. Tour” or “2026 N.C. Season”.
5. Paste one stop per line, or import a `.csv`, `.txt`, or `.json` file. Add a value column (`attendance`, `miles`, `crowd`, or `value`) to color the map by that total. Without a value column, color follows how many rows landed in each state or county. A time can follow the date: `2026-05-02 19:30`. A state or county can stand without a city: `2026-04-02, Florida, 8200`. Switching the data, the theme, or the map keeps a list you edited.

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

Each theme has a sample. **Tour** loads Billy Strings’ published 2026 U.S. dates, and states are colored by how many shows landed there. The road trip, season, and trail samples include a number column (miles, attendance, crowd) and are demos, not real schedules. **North Carolina** loads a county sample with times and values. Replace any sample with the dates you actually want to post.

Choose a frame (16:9, square, or 9:16), a length (8–15 seconds is a good post), and a color. Play draws the route. The scrubber parks on any frame. **Save poster** downloads that frame as a PNG. **Save video** tries an H.264 MP4, then a smaller size, then a recording if this browser refuses the first format. On an iPhone, **Share video** opens the share sheet. The poster still saves if a video cannot be built. Nothing you type is uploaded.

Your last list is kept in this browser only.

## What’s in the box

State and North Carolina county outlines are from the U.S. Census Bureau via [us-atlas](https://github.com/topojson/us-atlas) (ISC). City coordinates include [GeoNames](https://www.geonames.org/) cities with population over 1,000, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Fonts are Instrument Serif and Outfit, under the SIL Open Font License (`fonts/OFL-*.txt`). Map drawing uses d3-geo. The MP4 file is assembled with mp4-muxer (MIT). See `js/vendor/`.

`npm run bake` rebuilds `data/states.json`, `data/nc-counties.json`, and `data/cities.json`. You don’t need Node, or a network, to run the site.
