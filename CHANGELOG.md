# Changelog

## [0.16.0](https://github.com/aurkakoak/cadkit/compare/v0.15.1...v0.16.0) (2026-12-12)


### Features

* add incremental geometry, feature checkpoints and isolated design trials ([#15](https://github.com/aurkakoak/cadkit/issues/15)) ([888ba2a](https://github.com/aurkakoak/cadkit/commit/888ba2a8c3724de12c1025f5c7da6e9d74497f5e))

## [0.15.1](https://github.com/aurkakoak/cadkit/compare/v0.15.0...v0.15.1) (2026-12-12)


### Performance Improvements

* accelerate assembly builds, cached reopens and viewport updates ([#13](https://github.com/aurkakoak/cadkit/issues/13)) ([9f2df3b](https://github.com/aurkakoak/cadkit/commit/9f2df3bc7ddcf344856c11ffecf7e850eb1570c3))

## [0.15.0](https://github.com/aurkakoak/cadkit/compare/v0.14.0...v0.15.0) (2026-12-12)


### Features

* Compare straight and stepped heat-set pockets in **Heat-set inserts**, `cadkit inserts` or the `inspect_inserts` MCP tool. The desktop's 4.1 mm trial for a 4.0 mm M3 pocket is adjustable. A missing pilot measurement stays unverified. ([#12](https://github.com/aurkakoak/cadkit/pull/12))
* Print an engraved strip with a 4.0 mm straight control and four wider entries over the same bore. Omit `--entry-depth` to vary the full bore instead.

  ```sh
  cadkit insert-coupon --bore 4 --depth 6.7 --entry-depth 0.8 --diameters 4 4.05 4.1 4.15 4.2 --output entries.stl
  ```


### Bug Fixes

* stabilize cylindrical inspection, fit previews and cached design comparisons ([#10](https://github.com/aurkakoak/cadkit/issues/10)) ([37b92ee](https://github.com/aurkakoak/cadkit/commit/37b92ee908162b144ea26a3b33087b5731c1f248))

## [0.14.0](https://github.com/aurkakoak/cadkit/compare/v0.11.0...v0.14.0) (2026-12-12)


### Features

* add native geometry selection, saved requirements and design proposals ([33d2bcd](https://github.com/aurkakoak/cadkit/commit/33d2bcd100210559a8e560d7585c994fff8ada8d))

## [0.11.0](https://github.com/aurkakoak/cadkit/compare/v0.10.0...v0.11.0) (2026-12-12)


### Features

* add multi-agent desktop collaboration and native fit probes ([#6](https://github.com/aurkakoak/cadkit/issues/6)) ([ac7dd7f](https://github.com/aurkakoak/cadkit/commit/ac7dd7fb355396d3bc86d542ac36ac07ec89f324))

## [0.10.0](https://github.com/aurkakoak/cadkit/compare/v0.9.0...v0.10.0) (2026-12-06)


### Features

* add persistent agent focus, mid-run thumbs feedback, and show-before-edit skill cadence ([#4](https://github.com/aurkakoak/cadkit/issues/4)) ([c433ac2](https://github.com/aurkakoak/cadkit/commit/c433ac2417ea92323a621f4f8bf5c514948995da))

## [0.9.0](https://github.com/aurkakoak/cadkit/compare/v0.8.1...v0.9.0) (2026-12-06)


### Features

* add automatic rebuild diff, before/after compare, and ghost overlay ([#2](https://github.com/aurkakoak/cadkit/issues/2)) ([6f818b9](https://github.com/aurkakoak/cadkit/commit/6f818b9bb867f74c83edc02778bac34158d7da58))
