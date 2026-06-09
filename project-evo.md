# Project Schedule Analysis

## Table of Contents

1. [Overview](#overview)
2. [Baseline Plan (Initial Proposal)](#baseline-plan-initial-proposal)
3. [Updated Plan (Actual Execution)](#updated-plan-actual-execution)
4. [Baseline Task Dependency Flow](#baseline-task-dependency-flow)
5. [Updated Task Dependency Flow (Actual Execution)](#updated-task-dependency-flow-actual-execution)
6. [Schedule Analysis and Key Changes](#schedule-analysis-and-key-changes)
7. [Conclusion](#conclusion)

# Overview

This document compares the initial planned schedule (baseline) against the actual execution (updated plan) of the project.
It highlights major scheduling deviations, including delays, added features, bug fixing periods, feature refinements, and the introduction of additional parallel development work.

In the original schedule, the majority of complex development tasks were concentrated within the earlier weeks of the project timeline. This approach was intentional, as Weeks 5–7 were designed to act as contingency or “backup” weeks in case critical tasks could not be completed on time. This scheduling strategy provided the team with a reasonable margin for error if unexpected technical challenges, integration issues, or workload bottlenecks were encountered during development.

As development progressed, the actual implementation schedule evolved significantly from the original proposal. Several tasks required additional refinement, new features were introduced, and some activities were redistributed across later weeks to improve workload balancing and development efficiency. The updated schedule reflects the project’s real execution flow more accurately and demonstrates how the team adapted to changing project requirements and technical priorities.

# Baseline Plan (Initial Proposal)

The baseline schedule focused on completing the majority of the core development work within the first four weeks. Additional features such as weather overlays, local storage functionality, mobile integration, and deployment were reserved for the later stages of the project. This structure aimed to maximize available time for testing, debugging, and contingency handling during the final weeks.

```mermaid
gantt
    title Baseline Project Plan
    dateFormat  DD-MM-YYYY

    section Week 1
    Creating UI Wireframes         :a1, 22-03-2026, 7d
    Data Modeling                  :a2, 22-03-2026, 7d
    Desiging system architecture   :a1, 22-03-2026, 7d
    Environmental setup            :a3, 22-03-2026, 7d

    section Week 2
    Creating routing prototypes    :a4, 29-03-2026, 7d
    Testing AQI data retrieval     :a5, 29-03-2026, 7d
    Creating basic UI elements     :a6, 29-03-2026, 7d
    Creating mock data             :a7, 29-03-2026, 3d
    Mock Data Integration          :a8, after a7, 4d

    section Week 3
    Core routing logic             :a9, 05-04-2026, 4d
    AQI awareness                  :a10, after a9, 3d
    EV/Battery awareness           :a11, after a9, 3d
    Pollution overlay              :a12, 05-04-2026, 7d
    Direction Search System        :a13, 05-04-2026, 7d

    section Week 4
    Full Intergration with APIs    :a14, 12-04-2026, 7d
    Main features validation       :a15, 12-04-2026, 7d
    Mid-term presentation prep     :a16, 15-04-2026, 4d

    section Week 5
    Weather Overlay                :a17, 19-04-2026, 7d
    Local Storage                  :a18, 19-04-2026, 7d

    section Week 6
    Mobile Intergration            :a19, 26-04-2026, 7d
    UI Finalization                :a20, 26-04-2026, 7d

    section week 7
    Android Application Deployment :a21, 03-05-2026, 7d
    Web Application Deployment     :a22, 03-05-2026, 7d
    Final Testing                  :a23, 03-05-2026, 4d
    Bug fixes                      :a24, after a23, 3d
    Full System Validation         :a25, 03-05-2026, 7d

    section week 8
    Documentation                  :a26, 10-05-2026, 5d
    Peer Evaluation Document       :a27, 10-05-2026, 5d
    Project closure                :a28, 10-05-2026, 5d
```

# Updated Plan (Actual Execution)

The updated schedule demonstrates how the project evolved during implementation. Several tasks originally planned for later stages were brought forward or expanded to accommodate newly identified requirements and technical improvements. Additional weather-related systems, routing optimizations, UI enhancements, and bug fixing activities were integrated into the workflow.

Compared to the baseline schedule, the updated execution timeline also shows a greater level of parallel development work. Multiple features were developed simultaneously to maintain project momentum and ensure that critical functionalities could be integrated and tested within the available timeframe.

```mermaid
gantt
    title Baseline Project Plan
    dateFormat  DD-MM-YYYY

    section Week 1
    Creating UI Wireframes         :a1, 22-03-2026, 7d
    Data Modeling                  :a2, 22-03-2026, 7d
    Desiging system architecture   :a1, 22-03-2026, 7d
    Environmental setup            :a3, 22-03-2026, 7d

    section Week 2
    Creating routing prototypes    :a4, 29-03-2026, 7d
    Testing AQI data retrieval     :a5, 29-03-2026, 7d
    Creating basic UI elements     :a6, 29-03-2026, 7d
    Creating mock data             :a7, 29-03-2026, 3d
    Mock Data Integration          :a8, after a7, 4d

    section Week 3
    Core routing logic             :a9,  05-04-2026, 4d
    AQI awareness                  :a10, after a9, 3d
    Weather data extraction        :a11, after a9, 3d
    Pollution overlay              :a12, 05-04-2026, 7d
    Direction Search System        :a13, 05-04-2026, 7d

    section Week 4
    Full Intergration with APIs    :a14, 12-04-2026, 7d
    Weather Overlay                :a15, 12-04-2026, 7d
    Weather Full Intergration      :a16, 12-04-2026, 7d
    Local Storage design           :a17, 12-04-2026, 7d
    Beautify Ui                    :a18, 12-04-2026, 7d

    section Week 5
    Mid-term presentation prep     :a19, 19-04-2026, 4d
    Fully LocalStorage Intergration:a20, 19-04-2026, 7d
    EV/Battery awareness           :a21, 19-04-2026, 7d
    Minor bug fixes                :a22, 19-04-2026, 3d
    Main features validation       :a23, 19-04-2026, 7d

    section Week 6
    Mobile Intergration            :a24, 26-04-2026, 7d
    UI Finalization                :a25, 26-04-2026, 7d
    Android Application Deployment :a26, 26-04-2026, 7d
    Web Application Deployment     :a27, 26-04-2026, 7d
    Improvements to routing system :a28, 26-04-2026, 7d

    section week 7
    Final Testing                  :a29, 03-05-2026, 4d
    Bug fixes                      :a30, after a29, 3d
    Full System Validation         :a31, 03-05-2026, 7d

    section week 8
    Project Documentation          :a32, 10-05-2026, 7d
    Peer Evaluation Document       :a33, 10-05-2026, 5d
    Video Presentation             :a34, 10-05-2026, 7d
    Project closure                :a35, 10-05-2026, 7d
```

# Baseline Task Dependency Flow

The baseline dependency flow illustrates a relatively linear development process where core systems were completed first before progressing into feature integration, testing, deployment, and project closure activities.

```mermaid
graph TD

    A[Project Planning & Requirements]

    B[UI Wireframes]
    C[System Architecture Design]
    D[Environmental Setup]
    E[Data Modeling]

    F[Mock Data Creation]
    G[Mock Data Integration]

    H[Routing Prototype]
    I[AQI Data Retrieval Testing]
    J[Basic UI Elements]

    K[Core Routing Logic]
    L[AQI Awareness System]
    M[EV/Battery Awareness]
    N[Direction Search System]
    O[Pollution Overlay]

    P[Full API Integration]
    Q[Main Features Validation]

    R[Weather Overlay]
    S[Local Storage]

    T[Mobile Integration]
    U[UI Finalization]

    V[Android Deployment]
    W[Web Deployment]

    X[Final Testing]
    Y[Bug Fixes]
    Z[Full System Validation]

    AA[Documentation]
    AB[Project Closure]

    %% Planning phase
    A --> B
    A --> C
    A --> D
    A --> E

    %% Data preparation
    E --> F
    F --> G

    %% Prototype phase
    C --> H
    H --> K

    %% AQI systems
    I --> L
    K --> L

    %% Routing systems
    K --> M
    K --> N
    K --> O

    %% API integration
    G --> P
    L --> P
    N --> P

    %% Additional features
    P --> R
    P --> S

    %% Validation
    M --> Q
    R --> Q
    S --> Q
    P --> Q

    %% UI & Mobile
    J --> U
    Q --> U
    U --> T

    %% Deployment
    T --> V
    T --> W

    %% Testing flow
    V --> X
    W --> X

    X --> Y
    Y --> Z

    %% Closure
    Z --> AA
    AA --> AB
```

# Updated Task Dependency Flow (Actual Execution)

The updated dependency flow reflects a more iterative and interconnected development process. Additional systems such as weather integration, routing improvements, and local storage implementation introduced more dependencies between components. The updated flow also highlights how bug fixing, UI refinements, and feature improvements became integrated into the overall development lifecycle rather than remaining isolated final-stage tasks.

```mermaid
graph TD

    A[Project Planning & Requirements]

    B[UI Wireframes]
    C[System Architecture Design]
    D[Environmental Setup]
    E[Data Modeling]

    F[Mock Data Creation]
    G[Mock Data Integration]

    H[Routing Prototype]
    I[AQI Data Retrieval Testing]
    J[Basic UI Elements]

    K[Core Routing Logic]
    L[AQI Awareness System]
    M[Weather Data Extraction]
    N[Direction Search System]
    O[Pollution Overlay]

    P[Full API Integration]

    Q[Weather Overlay]
    R[Weather Full Integration]

    S[Local Storage Design]
    T[Fully LocalStorage Integration]

    U[EV/Battery Awareness]
    V[Routing System Improvements]

    W[Beautify UI]
    X[Minor Bug Fixes]

    Y[Main Features Validation]

    Z[Mobile Integration]

    AA[Android Application Deployment]
    AB[Web Application Deployment]

    AC[Final Testing]
    AD[Final Bug Fixes]
    AE[Full System Validation]

    AF[Documentation]
    AG[Project Closure]

    %% Planning
    A --> B
    A --> C
    A --> D
    A --> E

    %% Data preparation
    E --> F
    F --> G

    %% Routing foundation
    C --> H
    H --> K

    %% AQI systems
    I --> L
    K --> L

    %% Weather systems
    K --> M
    M --> Q
    P --> Q
    Q --> R

    %% Routing features
    K --> U
    K --> N
    K --> O

    %% API integration
    G --> P
    L --> P
    N --> P

    %% Storage systems
    P --> S
    S --> T

    %% Improvements
    K --> V
    P --> V

    %% UI improvements
    J --> W
    O --> W

    %% Validation
    T --> Y
    U --> Y
    R --> Y
    V --> Y
    X --> Y

    %% Bug fixing
    W --> X
    V --> X

    %% Mobile integration
    Y --> Z

    %% Deployment
    Z --> AA
    Z --> AB

    %% Testing
    AA --> AC
    AB --> AC

    AC --> AD
    AD --> AE

    %% Closure
    AE --> AF
    AF --> AG
```

# Schedule Analysis and Key Changes

Several major differences can be observed between the baseline and updated schedules:

| Area                 | Baseline Plan                  | Actual Execution                                        |
| -------------------- | ------------------------------ | ------------------------------------------------------- |
| Weather System       | Single weather overlay task    | Expanded into extraction, overlay, and full integration |
| EV/Battery Awareness | Implemented in Week 3          | Delayed to Week 5                                       |
| Local Storage        | Single implementation task     | Split into design and full integration                  |
| UI Development       | Basic UI finalization          | Additional beautification and iterative refinement      |
| Routing System       | Initial implementation only    | Additional optimization and improvement phase added     |
| Bug Fixing           | Primarily final-stage activity | Conducted continuously throughout development           |
| Deployment           | Planned for Week 7             | Began during Week 6                                     |
| Work Distribution    | Front-loaded schedule          | More balanced parallel development                      |

These changes demonstrate how the project adapted dynamically throughout development. Instead of strictly following the original sequential workflow, the team adopted a more flexible and iterative implementation strategy to better handle integration complexity, feature expansion, and refinement requirements.

# Conclusion

Overall, the updated project schedule reflects a realistic evolution from the original baseline plan. While the initial proposal provided a strong structural foundation, the actual execution required several adjustments to accommodate technical challenges, additional features, and ongoing system improvements.

Despite these modifications, the team successfully maintained project progression by redistributing workloads, introducing parallel development activities, and continuously refining key systems throughout implementation. The final execution plan ultimately resulted in a more polished and feature-complete product while still maintaining alignment with the project’s overall objectives and deadlines.
