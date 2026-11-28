# Credits: launch video

The film is a HyperFrames project (HTML rendered to video by [HyperFrames](https://github.com/heygen-com/hyperframes), MIT).

**Picture.** A real screen recording of the app scanning "cafes in Dubai" (`assets/scan.mp4`, the same file as
`assets/scan-tiles.mp4` in the repository root), shown at 4.5x speed with the sidebar cropped out. The numbers on the
last card (224 leads, 88 with an email, 106 seconds) are that run's own results, listed in the repository README.

**Sound.** All CC0 (public domain), from Freesound via Openverse. No credit is required; it is given anyway.

| Use | Title | Author | Source |
| --- | --- | --- | --- |
| Music bed | 30-Second Upbeat Background Loop | circlevalleysounds | https://freesound.org/people/circlevalleysounds/sounds/725884 |
| Number pop | UI Series: Hollow pop | brandondelehoy | https://freesound.org/people/brandondelehoy/sounds/333428 |
| Number pop | GASP_UI_Pop_1 | Rob_Marion | https://freesound.org/people/Rob_Marion/sounds/541993 |
| Number pop | GASP_UI_Pop_2 | Rob_Marion | https://freesound.org/people/Rob_Marion/sounds/541991 |
| End-card impact | Riser Hit sfx 044 | AudioPapkin | https://freesound.org/people/AudioPapkin/sounds/649826 |

Files were levelled and trimmed with ffmpeg; the originals are not redistributed here.

**Render.** From this folder: `npx hyperframes@0.9.104 render --quality looks -o ../../assets/launch-video.mp4`
(needs Node 22+, FFmpeg and Chrome). Check it first with `npx hyperframes@0.9.104 check`.
