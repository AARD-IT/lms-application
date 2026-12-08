# Analytics Avenue LMS

A Learning Management System (LMS) for organizing technical training
programs, learning resources, assessments, learner progress, and
enrollment workflows.

> **Project note:** This README describes the project at a feature level
> based on the available project context. Verify the actual repository
> scripts, environment variable names, API routes, and deployment
> configuration before using the setup commands in a production
> environment.

## Table of Contents

-   [Overview](#overview)
-   [Key Features](#key-features)
-   [Technology Stack](#technology-stack)
-   [Application Architecture](#application-architecture)
-   [Local Development Setup](#local-development-setup)
-   [Environment Configuration](#environment-configuration)
-   [Resource Security](#resource-security)
-   [Enrollment and Coupon Workflow](#enrollment-and-coupon-workflow)
-   [Deployment Overview](#deployment-overview)
-   [Development Guidelines](#development-guidelines)
-   [Troubleshooting](#troubleshooting)

## Overview

Analytics Avenue LMS provides a centralized learning environment for
data and analytics programs. It supports learner and administrator
workflows, course and program access, learning materials, video
resources, datasets, assessments, and learner support.

The application is designed to keep program information and learner
access dynamic, with business rules managed through backend services and
database records wherever supported by the existing implementation.

## Key Features

### Learner Features

-   Learner registration, login, and profile management
-   Browse courses and program packages
-   Course and package access based on the configured enrollment and
    authorization rules
-   Learning videos and study resources
-   Resource folders and subfolders
-   PDF and document viewing
-   CSV dataset viewing and download options, where implemented
-   Learning progress tracking
-   Practical assessments and tasks
-   Certificates
-   Notifications and event updates
-   Support ticket submission and tracking
-   Internship, placement, and project-related program information,
    where configured

### Administrator Features

-   Manage learners and learner access
-   Manage courses, programs, and learning content
-   Upload, map, and maintain resources
-   Manage global and course-specific resources
-   Manage learning videos and thumbnails
-   Manage assessments and tasks
-   Manage certificates and learner progress
-   Manage support tickets
-   Configure coupons and program offers through the existing
    administration workflow
-   Review enrollment and payment-related information
-   Manage events and live sessions

### Program and Enrollment Features

-   Full LMS and individual program enrollment
-   Coupon validation and discounted pricing
-   PIN-based program activation, where enabled
-   Payment integration through the configured payment gateway
-   Enrollment and access verification
-   Program benefits and package information

## Technology Stack

The project uses a MERN-oriented architecture. Confirm exact package
versions in the project manifests.

  -----------------------------------------------------------------------
  Layer                               Technology
  ----------------------------------- -----------------------------------
  Frontend                            React, Vite, JavaScript/TypeScript
                                      as used in the project

  Styling                             Existing project styling system and
                                      Analytics Avenue design system

  Backend                             Node.js, Express.js

  Database                            MongoDB

  Authentication                      Existing authentication and
                                      session/JWT implementation

  Resource storage                    Google Drive integration and/or
                                      configured storage services

  Payments                            Razorpay integration, where
                                      configured

  Deployment                          Existing hosting and deployment
                                      configuration
  -----------------------------------------------------------------------

## Application Architecture

The application is organized into frontend and backend components.

``` text
Analytics Avenue LMS
├── Client / Frontend
│   ├── Authentication
│   ├── Browse Courses
│   ├── Learner Dashboard
│   ├── Resource Viewer
│   ├── Tasks and Assessments
│   ├── Enrollment and Coupons
│   └── Admin Dashboard
│
└── Server / Backend
    ├── Authentication and Authorization
    ├── Course and Program APIs
    ├── Enrollment and Payment APIs
    ├── Coupon Management
    ├── Resource and Streaming APIs
    ├── Learner and Admin APIs
    ├── Assessment and Task APIs
    └── Database Models and Services
```

Use the actual directory structure in the repository as the
authoritative reference.

## Local Development Setup

### Prerequisites

Install the tools required by the project:

-   Node.js version compatible with the repository
-   npm
-   MongoDB instance or configured MongoDB Atlas database
-   Git, for developers managing the repository
-   Required Google Drive, payment, email, or other service credentials,
    if those integrations are enabled

### 1. Clone or open the project

Open the authorized project workspace. Do not copy files from unrelated
project directories.

### 2. Install dependencies

Run these commands from the directories that contain the respective
`package.json` files:

``` bash
npm install
```

Install frontend and backend dependencies separately if the project has
separate client and server directories.

### 3. Configure environment variables

Create local environment files using the project's existing
environment-variable templates or configuration documentation.

Do not commit `.env` files or credentials.

### 4. Start the backend

From the backend directory, use the start or development script defined
in its `package.json`.

Example only:

``` bash
npm run dev
```

If the project uses a different script, follow the backend
`package.json`.

### 5. Start the frontend

From the frontend directory, use the script defined in its
`package.json`.

Example only:

``` bash
npm run dev
```

Vite typically prints the local development URL in the terminal.

## Environment Configuration

The application may require configuration for:

-   MongoDB connection
-   Frontend API base URL
-   Authentication and session security
-   Google Drive integration
-   Payment gateway credentials and webhook configuration
-   Email or notification services
-   File upload and streaming settings
-   Allowed frontend origins and CORS

Use the exact variable names already defined in the backend and frontend
source code or deployment settings.

### Security Rules

-   Never place private service credentials in frontend environment
    variables.
-   Never commit secrets, private keys, service-account files, or
    production tokens.
-   Use separate credentials for local development and production.
-   Keep production secrets in the hosting provider's secret-management
    settings.
-   Rotate credentials immediately if they are accidentally exposed.

## Resource Security

The Resource section supports access to learning materials and datasets.

The intended secure resource flow is:

1.  The learner opens a resource using an LMS-controlled resource
    identifier.
2.  The backend resolves the identifier to the private resource mapping.
3.  The backend verifies authentication and resource permissions.
4.  The authorized resource is returned or streamed through the
    configured LMS service.

For protected resources:

-   Keep original storage URLs and file identifiers private where the
    implementation supports it.
-   Do not rely on URL hiding alone for authorization.
-   Validate permissions on resource and streaming requests.
-   Use short-lived or session-bound playback authorization where
    implemented.
-   Do not expose private storage credentials to the browser.

**Security limitation:** A system can restrict unauthorized access and
prevent a copied protected URL from being reused without authorization.
It cannot completely prevent an authorized learner from capturing
content while it is legitimately displayed or played.

## Enrollment and Coupon Workflow

The enrollment workflow uses the existing backend program, coupon,
payment, and authorization logic.

A typical flow is:

1.  Learner browses a program.
2.  Learner applies a coupon, if available.
3.  Backend validates coupon eligibility and configured pricing.
4.  The frontend displays the confirmed price and savings.
5.  Learner proceeds through the existing enrollment and payment
    process.
6.  Backend verifies payment or the applicable activation requirements.
7.  The learner receives the access configured for the enrolled program.

Coupon codes, prices, program mappings, benefits, validity, and usage
limits should be managed through the existing database-backed
administration system where supported---not hardcoded in frontend
components.

## Deployment Overview

The project has previously used a hosted frontend, a hosted Node.js
backend, and a custom domain. The current deployment configuration
should be checked before making changes.

Before deploying:

-   Confirm the correct branch and release commit.
-   Verify frontend API configuration.
-   Verify backend environment variables.
-   Confirm MongoDB connectivity.
-   Confirm CORS and allowed origins.
-   Verify payment gateway and webhook settings.
-   Verify resource storage permissions.
-   Run the production build.
-   Test login, enrollment, resource viewing, and payment flows.
-   Review logs for secrets before sharing them.

Do not deploy local changes without the required review and approval.

## Development Guidelines

-   Inspect existing code before implementing a feature.
-   Reuse existing models, services, APIs, and authorization logic.
-   Keep learner, course, resource, and coupon data dynamic.
-   Avoid hardcoded IDs, prices, permissions, or sample records in
    production flows.
-   Validate authorization on the backend.
-   Preserve existing functionality when updating UI or business logic.
-   Test responsive layouts and relevant user workflows.
-   Do not modify deployment or CI/CD configuration unless the task
    explicitly requires it.
-   Follow the project's current Git and review process.

## Troubleshooting

### Port already in use

If the backend reports `EADDRINUSE`, identify the process using the
configured port and stop or reconfigure the correct process. Do not
terminate an unrelated application.

### MongoDB connection failure

Check:

-   Connection string is correctly configured
-   Network access is allowed
-   Database credentials are valid
-   The database service is available

Do not print full connection strings or credentials in logs.

### Frontend API requests fail

Check:

-   Backend is running
-   API base URL is correct
-   CORS configuration permits the frontend origin
-   The requested route and HTTP method exist
-   Authentication headers are sent where required

### Resource access is denied

Check:

-   Learner is authenticated
-   Course or package access is valid
-   Resource is mapped to the correct course or global category
-   Resource UUID mapping is correct
-   Backend authorization and storage permissions are valid

### Build or dependency errors

Check the correct project directory, verify that `package.json` exists,
and install dependencies from that directory. Use the scripts defined by
the project's package manifest.

------------------------------------------------------------------------

## Project Status

This README is a general project guide. Update it whenever the
repository's architecture, setup instructions, supported features, or
deployment process changes.

For exact commands and environment variables, consult the current
frontend and backend `package.json` files, environment templates, and
project configuration.
