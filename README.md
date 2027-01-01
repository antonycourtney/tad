# Tad

This repository contains the source code for [Tad](https://www.tadviewer.com), an application for viewing and analyzing tabular
data sets.

The Tad desktop application lets you quickly view and explore tabular data: CSV, TSV, Parquet and Avro files, the tables of SQLite and DuckDB database files, dataset folders and globs of Parquet or CSV files, and data piped in from another command.
Internally, the application is powered by an in-memory instance of [DuckDB](https://duckdb.org/), a fast, embeddable database engine optimized for analytic queries.

The core of Tad is a React UI component that implements a hierarchical pivot table. It lets you combine pivots (down the side and across the top), filters, aggregations, sorting, calculated columns, colors by value, and the choice, order and format of the columns. Tad delegates to a SQL database for storage and analytics, and generates SQL queries to perform all
analytic operations specified in the UI.

Tad can be launched from the command line like this:

    $ tad movie_metadata.csv

This opens a window with a scrollable view of the whole file. A few clicks in the sidebar pivot it by country and director, sorted by gross:

![Tad screenshot](doc/site/images/tad-site-screenshot.png "Movies pivoted by country and director, sorted by gross")

Tad renders the table with its own grid, which draws only the rows and columns in view. It scrolls through the whole of a large data set (millions of rows) smoothly, and asks DuckDB only for the rows on screen. A 50-million-row CSV (5.9 GB) opens in under 3 seconds on an M-series Mac.

Tad also opens files that aren't on disk: **File › Open Location** (⌘L, or Ctrl+L) takes an `s3://`, `https://` or other address DuckDB reads, or a pattern such as `s3://my-bucket/logs/*.parquet` to open many files as one table. A link copied from the S3 console is opened as its `s3://` address.

The [Quick Start](doc/site/quickstart.html) (Help › Quick Start Guide in the app) walks through opening files, the column menu, filters, pivot tables, saving and export.

## Files in S3

Tad opens files in S3 by their URL:

    $ tad s3://my-bucket/path/events.parquet

A bucket or folder (`tad s3://my-bucket/` or `tad s3://my-bucket/path/`) is browsed in Data sources: open its folders, and click a file to see it.

**S3 connections.** The **+** in Data sources adds an S3 connection: an AWS profile from `~/.aws/config` or `~/.aws/credentials`, with all the buckets it can list, or one bucket or folder. Each connection shows its profile, account, role and region under its name, and files opened from it are read with that profile's credentials, so connections for different AWS accounts can be open side by side. Tad keeps them for next time; the × on a connection removes it. To begin with, there's one for the credentials Tad was started with (`AWS_PROFILE`, or `AWS_ACCESS_KEY_ID`), if any. Profiles are set up with the AWS CLI: `aws configure sso` for IAM Identity Center, or `aws configure --profile NAME` for access keys.

For a private bucket, Tad uses your AWS credentials: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (plus `AWS_SESSION_TOKEN` for temporary credentials) if they're set, or else the profile `AWS_PROFILE` names in `~/.aws/config` (the default profile if it's unset), with static keys, SSO (run `aws sso login` first) or a `credential_process`. On a Mac, an app opened from the Finder or the `tad` command doesn't get your shell's environment; `launchctl setenv AWS_PROFILE my-profile` sets it for apps opened after it.

# Installing Tad

The easiest way to install the Tad desktop app is to use a pre-packaged binary release, for macOS (Intel and Apple silicon), and Windows and Linux (Intel and ARM). See [the Tad website](https://www.tadviewer.com) for the latest release and download links, or go straight to the [releases](https://github.com/antonycourtney/tad/releases) page.

Tad is also in Homebrew (`brew install --cask tad`) and in Scoop's Extras bucket (`scoop install extras/tad`).

On Windows, the installer can run silently, to roll Tad out to many computers:

    Tad-Setup-1.0.0.exe /S /allusers      # for every user of the computer, in Program Files (as administrator)
    Tad-Setup-1.0.0.exe /S /currentuser   # for the current user only

On an ARM PC, the installer is `Tad-Setup-1.0.0-arm64.exe`, with the same options.

To uninstall silently: `"C:\Program Files\Tad\Uninstall Tad.exe" /S /allusers`. Tad checks GitHub for a new version once a day; setting the environment variable `TAD_NO_UPDATE_CHECK=1` for its users turns that off.

# Problems and ideas

[Open an issue on GitHub](https://github.com/antonycourtney/tad/issues), or email [tad-feedback@tadviewer.com](mailto:tad-feedback@tadviewer.com) if you'd rather. Email is best for anything private, such as a file you can't share publicly. To report a security problem, see [SECURITY.md](SECURITY.md).

# License

Tad is MIT licensed: free for personal and commercial use, with no separate EULA. See [LICENSE](LICENSE).

# History and What's Here

Tad was initially released in 2017 as a standalone desktop application for viewing and exploring CSV files.

The core of Tad is a React UI component that implements a hierarchical pivot table that allows you to specify a combination of pivot, filter, aggregate, sort, column selection, column ordering and basic column formatting operations. Tad delegates to a SQL database for storage and analytics, and generates SQL queries to perform all
analytic operations specified in the UI.

This repository is a modular refactor of the original Tad source code, with several key improvements on the original code base:

- The repository is organized as a modular monorepo using [npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces).
- The code has been ported to TypeScript and the UI code has been updated to React Hooks.
- There is support for communicating with multiple database back ends for reltab (Tad's SQL generation and query evaluation layer), in addition to the original sqlite. Current backends (in varying degrees of completeness) include DuckDB, Snowflake, Google BigQuery, and AWS Athena (Presto)
- There is a minimal proof-of-concept web-based front-end to demonstrate how Tad can be deployed on the web.
- The core Tad pivot table component now builds in its own module independent of any front end. This should allow embedding the Tad pivot table in other applications or contexts.

## The Essential Packages

The core packages that are used to build Tad are found in the [packages](./packages) sub-directory. These are the packages
used to build the Tad desktop application:

- [**reltab**](./packages/reltab) - The core abstraction used in Tad for programmatically constructing and executing relational SQL queries. This also defines the driver interface implemented by specific database back-ends, and a small, transport-agnostic remoting layer to allow queries and results to be transmitted between a web browser
  (or electron renderer process) and a reltab backend server.
- [**reltab-duckdb**](./packages/reltab-duckdb/) -- reltab driver for DuckDB
- [**reltab-sqlite**](./packages/reltab-sqlite/) -- reltab driver for SQLite
- [**aggtree**](./packages/aggtree/) - A library built on top of reltab for constructing pivot trees from relational queries.
- [**tadviewer**](./packages/tadviewer/) - The core Tad pivot table UI as a standalone, embeddable React component.
- [**tad-app**](./packages/tad-app/) - The Tad desktop application, built with Electron

## Experimental Packages

This repository also includes a number of proof-of-concept experimental packages, in varying states of completeness. These are provided for reference and as a starting
point for further investigation and development.

- [**tadweb-app**](./packages/tadweb-app/) - A minimal web app built with [tadviewer](./packages/tadviewer/), to demonstrate Tad running in a web browser.
- [**tadweb-server**](./packages/tadweb-server/) - A reference web server for serving the Tad web app and providing the reltab back end.
- [**reltab-aws-athena**](./packages/reltab-aws-athena/) - reltab driver for AWS Athena
- [**reltab-bigquery**](./packages/reltab-bigquery/) - reltab driver for Google BigQuery
- [**reltab-snowflake**](./packages/reltab-snowflake/) - reltab driver for Snowflake

# Building Tad from Source

Detailed instructions on building tad from sources available in [doc/building.md](doc/building.md)
