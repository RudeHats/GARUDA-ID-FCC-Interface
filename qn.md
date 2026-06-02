


The Ground Control Station (GCS) has been implemented as a cross-platform desktop application built using a Python as backend and a JavaScript/HTML/CSS frontend, packaged using Tauri. The frontend provides a real-time mission interface for monitoring rocket telemetry, sending commands, and visualizing flight status, while the backend manages hardware communication, telemetry parsing, checksum validation, data logging, and telemetry forwarding to the frontend through WebSocket communication. 

 

The implemented architecture ensures: 

 

 • Continuous and uninterrupted telemetry reception at 10 Hz 
• Reliable bidirectional command transmission 
• Data integrity through checksum verification 
• Persistent telemetry logging for post-flight analysis 
• Real-time visualization of flight parameters and system status 

 

ID-FCC INTERFACE (FRONT-END) DESIGN 

 

Fig. Real-Time Dual Channel full-duplex Connection & Vehicle Status Register  

 

Ground Station Frontend Architecture 

 

The frontend is implemented as a single-page application running inside a Electron webview using modern JavaScript (ES6). The interface integrates multiple real-time visualization components for mission monitoring and operator interaction. 

 

Key Implemented Features: 

 

• Telemetry Panels: Real-time numerical display of altitude, pressure, acceleration, orientation angles, GPS coordinates, battery voltage, and sensor health status. 

 

• Real-Time Graphs: Live plotting of acceleration, altitude, pressure, and velocity data with continuous updates every 100 ms using Chart.js. 

 

 

Fig. Live GPS Tracking Map Interface and 3D Orientation 

• GPS Tracking Interface: A Leaflet-based live map displaying rocket, payload, and ground station positions along with trajectory overlays and distance calculations. 

 

 

Fig. Integrated Mission Control Command Interface & RAW telemetry 

 

• 3D Flight Visualization: A Three.js-based 3D rocket model displaying roll, pitch, and yaw orientation using IMU telemetry. 

 

• Status Monitoring System: A 16-bit flight status indicator implemented using labeled LED-based visual indicators representing launch, burnout, apogee, drogue deployment, and main deployment states. 

 

• Mission Command Interface: Dedicated command controls for SMT, SFT, and STOP operations, including an Arm/Disarm safety mechanism compliant with mission requirements. 

 

• Alert and Fault Monitoring: Visual and audio warning systems for low battery, communication loss, checksum errors, and sensor failures. 

 

 

Fig. Dynamic Telemetry Graphs  

 

Backend System Architecture 

 

The backend has been implemented using Python 3.10+ and operates as a dedicated telemetry processing layer communicating with the frontend through Flask-SocketIO WebSocket services. The backend continuously receives telemetry data from the rocket through USB-to-RS232 serial communication, validates packet integrity using checksum verification, logs telemetry data to CSV storage, and distributes processed telemetry to the frontend in real time. 

 

Fig. Ground Station Telemetry Processing Pipeline 

 

The telemetry processing pipeline operates using dedicated non-blocking communication threads to ensure uninterrupted data reception and continuous frontend updates throughout all mission phases. Separate full-duplex communication ports are implemented for rocket and payload telemetry streams, enabling simultaneous monitoring of both systems. 

 

GCS – Software Architecture Workflow 

 

The implemented Ground Control Station (GCS) software architecture fulfills all mission and competition requirements for continuous telemetry reception, command transmission, and real-time flight monitoring. 

 

Continuous Data Reception: 

 

The backend operates using dedicated non-blocking communication threads that continuously read telemetry data from the serial interfaces without interruption. Incoming data packets are processed, validated, and forwarded to the frontend at the required 10 Hz update rate, ensuring uninterrupted real-time telemetry throughout all mission phases. 

 

Payload Data Handling: 

 

The system supports independent telemetry streams for both the rocket and payload (CanSat) through separate full-duplex communication ports: Port-R (Rocket) and Port-C (CanSat). The frontend successfully displays the live positions and telemetry of both systems simultaneously on the mission map interface. 

 

Data Integrity and Error Handling: 

 

Checksum verification has been implemented and validated to ensure that only error-free telemetry packets are processed, displayed, and logged. Corrupted packets are automatically rejected, improving communication reliability and data integrity. 

 

Telemetry Logging: 

 

All received telemetry data is automatically stored in CSV log files for post-flight analysis and mission reconstruction. Timestamped logging has been verified during ground testing and communication validation. 

 

Command Transmission Capability: 

 

The frontend includes a validated mission command interface for SMT, SFT, and STOP commands with visual confirmation feedback and safety interlocks for reliable operation. 

 

Real-Time Visualization: 

 

Real-time graphs, GPS tracking maps, status indicators, and 3D rocket orientation visualization are continuously updated during operation, enabling intuitive monitoring of flight status and system health. 

 
