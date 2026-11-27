# :iphone: Mimic - Web

The phone interface for Mimic Local. It uses Vue, TypeScript, and Stylus and is served by the local Rift service. Runtime game metadata comes from the League client's local asset API; the web UI does not request third-party APIs, analytics, fonts, stylesheets, or image hosts.

## Development

You will need [Yarn](https://yarnpkg.com/lang/en/) for developing the web component.

After checking out the source, run `yarn install` to install all dependencies. You will only need to do this after pulling updates from Github.

During development, you can use `yarn serve` to start a webserver at [localhost:8080](http://localhost:8080). This webserver uses Hot Module Reloading to automatically refresh the UI whenever a file is edited.

Building a release bundle can be done using `yarn build`. This will generate a folder called `dist/` that contains all files needed to deploy.

Building is managed through vue-cli. It takes care of automatically optimizing, minifying, transpiling and everything else.

## License

The web component is released under the MIT license. See the repository's [LICENSE](../LICENSE).
