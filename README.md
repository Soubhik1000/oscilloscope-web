# NanoScope — Open-Source DIY USB Oscilloscope

A low-cost, open-source, browser-based USB oscilloscope built using Arduino Nano and ESP32-C3.

NanoScope combines affordable DIY hardware with a Web Serial-powered interface to provide real-time waveform visualization, voltage measurement, and intelligent sampling control.

**Key highlights:**
- Up to **80,660 samples/second** on ESP32-C3.
- Up to **75,444 samples/second** on Arduino Nano.
- Supports **-24V to +24V AC/DC input**.
- 12-bit ADC resolution on ESP32-C3.
- Live 3-point hardware calibration.
- Automatic and manual sample-rate control.
- Bad-packet detection and filtering.
- 100% single-layer PCB designs with no jumper wires.

---

## Screenshots

Real oscilloscope output captured using the NanoScope web application.

![NanoScope Screenshot 1](assets/screenshots/scope-1.png)

![NanoScope Screenshot 2](assets/screenshots/scope-2.png)

![NanoScope Screenshot 3](assets/screenshots/scope-3.png)

![NanoScope Screenshot 4](assets/screenshots/scope-4.png)

![NanoScope Screenshot 5](assets/screenshots/scope-5.png)

---

## Hardware Versions

NanoScope currently supports two microcontroller platforms:

| Specification | Arduino Nano | ESP32-C3 |
|---|---:|---:|
| Maximum Sampling Rate | 75,444 S/s | 80,660 S/s |
| ADC Resolution | 10-bit | 12-bit |
| Input Voltage Range | ±24V | ±24V |
| AC/DC Measurement | Yes | Yes |
| Calibration | 3-point | 3-point |
| PCB Layers | Single Layer | Single Layer |
| Jumper Wires | None | None |

*Sampling rates represent the measured performance of the current implementations.*

## Circuit Diagrams

### Arduino Nano Version

![NanoScope Arduino Nano Circuit Diagram](assets/circuits/nanoscope-nano-circuit.png)

### ESP32-C3 Version

![NanoScope ESP32-C3 Circuit Diagram](assets/circuits/nanoscope-esp32-c3-circuit.png)

---

## Key Features

### 1. Wide Input Voltage Range

NanoScope supports AC and DC signal measurements from **-24V to +24V** using its input voltage divider and DC-bias protection circuit.

The input range can be expanded by modifying the voltage-divider resistor values and recalibrating the device.

### 2. Live 3-Point Calibration

Dedicated calibration headers are available directly on the PCB.

- GND — 0V reference
- 3.3V — Low-voltage reference
- 5V — High-voltage reference

These references allow users to calibrate voltage scaling directly through the web application.

### 3. Intelligent Sample-Rate Control

NanoScope provides two sampling modes:

**Auto Mode**
- Automatically monitors bad packets.
- Dynamically reduces sampling speed when packet errors increase.
- Helps maintain a clean waveform stream.

**Manual Mode**
- Allows users to select their preferred sampling rate.
- Keeps the selected sampling speed under user control.

### 4. Bad-Packet Filtering

The web application detects and discards corrupted packets before waveform rendering.

This prevents invalid samples from unnecessarily distorting the displayed waveform.

### 5. Single-Layer PCB Design

Both hardware versions feature a true single-layer PCB design.

- All PCB traces are routed on the bottom copper layer.
- No jumper wires are required.
- Suitable for DIY toner-transfer etching.
- Compatible with standard PCB fabrication services.

---

## Performance Notes

### Arduino Nano (CH340 Clone)

Arduino Nano boards using CH340 USB-to-serial converters may experience some initial instability.

- Allow approximately 1–2 minutes of warm-up after connecting.
- Less than 10% bad packets is considered usable in the current implementation.
- The web application filters corrupted packets before displaying the waveform.

### ESP32-C3

The ESP32-C3 implementation provides improved streaming stability.

- 80,660 samples/second.
- 12-bit ADC resolution.
- 0.00% bad packets during the reported steady-streaming tests.
- Stable operation from cold boot.

---

## Repository Structure

```text
NanoScope/
│
├── esp32_scope/
|   └── esp32_scope.ino
|
├── oscilloscope_code/
|   └── oscilloscope_code.ino
|
├── Arduino_Nano_Version/
│   ├── Firmware/
│   ├── Gerber/
│   ├── DIY_Home_Etch/
│   ├── Source_EasyEDA/
│   ├── Assembly_Guide.pdf
│   └── BOM_*.csv
│
├── ESP32_C3_Version/
│   ├── Firmware/
│   ├── Gerber/
│   ├── DIY_Home_Etch/
│   ├── Source_EasyEDA/
│   ├── Assembly_Guide.pdf
│   └── BOM_*.csv
│
├── index.html
├── scope.js
├── style.js
|
├── PCB_Oscilloscope-Circuit-(Nano And ESP32).pdf
│
├── assets/
│   ├── screenshots/
│   │   ├── scope-1.png
│   │   ├── scope-2.png
│   │   ├── scope-3.png
│   │   ├── scope-4.png
│   │   └── scope-5.png
│   │
│   └── circuits/
│       ├── nanoscope-nano-circuit.png
│       └── nanoscope-esp32-c3-circuit.png
│
└── README.md
```

---

## How to Build the PCB

### Option 1: Order Online

1. Download the appropriate `Gerber_*.zip` archive from the Arduino Nano or ESP32-C3 version directory.
2. Upload the ZIP archive to a PCB fabrication service such as JLCPCB, PCBWay, or LionCircuits.
3. Select standard 1.6 mm FR-4 PCB thickness.
4. Order your PCB.

### Option 2: DIY Toner Transfer Etching

1. Download `DIY_All_In_One_A4_Nano_and_ESP32C3_600DPI.pdf` or the individual 1:1 PDFs from `DIY_Home_Etch/`.
2. Print using a laser printer on glossy or transfer paper.
3. **Important:** Print at 100% / Actual Size. Never select Fit to Page.
4. Verify the printed board dimensions using a ruler.
5. Transfer the bottom copper layout onto clean copper-clad FR-4.
6. Etch using ferric chloride or ammonium persulfate.
7. Drill the component holes.
8. Transfer the mirrored top-side labels using the corner mounting holes for alignment.
9. Assemble the components using the Assembly Guide and BOM.

### Option 3: Customize Using EasyEDA

1. Open EasyEDA Standard.
2. Navigate to File → Open → EasyEDA.
3. Import the `.json` source files from the appropriate `Source_EasyEDA/` directory.
4. Modify the circuit or PCB layout as required.

---

## Calibration & Usage

1. Flash the appropriate NanoScope firmware onto your Arduino Nano or ESP32-C3.
2. Connect the device to your computer using USB.
3. Open the NanoScope Web App in a Chromium-based browser (Chrome, Edge, or Brave).
4. Click **Connect via Web Serial** and select your device.
5. Connect your probe's PROB+ and PROB- terminals to the onboard GND, 3.3V, and 5V calibration headers as appropriate.
6. Perform the 3-point calibration in the web application.
7. Select Auto or Manual sample-rate mode.
8. Start measuring and viewing waveforms in real time.

---

## Future Goals

NanoScope is an ongoing open-source hardware and software project.

**Next milestone: 1 MS/s (1,000,000 samples/second)**

The goal is to improve real-time sampling performance while keeping the hardware affordable, accessible, and DIY-friendly.

Other improvements and contributions are welcome.

---

## Contributing

Contributions are welcome!

You can help NanoScope by:
- Improving firmware performance.
- Optimizing the Web Serial communication system.
- Improving waveform rendering.
- Developing better PCB layouts.
- Testing hardware on different microcontrollers.
- Reporting bugs and suggesting new features.

Feel free to open an issue or submit a pull request.

---

## License

NanoScope is an open-source hardware and software project.

You are free to build, modify, customize, and share your own versions of NanoScope.

See the repository license for applicable terms.

---

**NanoScope — Making DIY Oscilloscopes Accessible.**