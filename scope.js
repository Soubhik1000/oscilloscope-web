
"use strict";

// ==========================================
// CONFIGURATION
// ==========================================

const BAUD_RATE = 115200;

const MAX_SAMPLES = 8192;

const HEADER_1 = 0xA5;
const HEADER_2 = 0x5A;

const ADC_MAX = 1023;
const ADC_REFERENCE = 5;

// Provisional estimate only.
// Calibrate using known safe DC voltages for better accuracy.
// const DEFAULT_ZERO_ADC = 331;
const DEFAULT_ZERO_ADC = 314;


const CALIBRATION_KEY = "nanoScopeCalibrationV1";


// ==========================================
// HTML ELEMENTS
// ==========================================

const connectBtn = document.getElementById("connect");
const pauseBtn = document.getElementById("pause");
const streamBtn = document.getElementById("stream");
const disconnectBtn = document.getElementById("disconnect");

const timeDiv = document.getElementById("timeDiv");
const voltsDiv = document.getElementById("voltsDiv");

const canvas = document.getElementById("scope");
const ctx = canvas.getContext("2d");

const valueDisplay = document.getElementById("value");


// ==========================================
// SERIAL STATE
// ==========================================

let port = null;
let reader = null;
let writer = null;

let connected = false;
let streaming = false;
let paused = false;

let readTask = null;


// ==========================================
// SAMPLE BUFFER
// ==========================================

const samples = new Uint16Array(MAX_SAMPLES);

let sampleIndex = 0;
let sampleCount = 0;

let latestADC = 0;
let latestVoltage = 0;

let totalADC = 0;
let averageADC = 0;


// Recent samples for calibration
const recentADC = [];

const MAX_RECENT_ADC = 512;


// ==========================================
// SAMPLE RATE
// ==========================================

let measuredSampleRate = 0;

let rateCounter = 0;
let rateStartTime = performance.now();


// ==========================================
// CALIBRATION
// ==========================================

let calibration = {
    zeroADC: DEFAULT_ZERO_ADC,
    // countsPerVolt: 8.4,
    countsPerVolt: 8.93,
    calibrated: false
};

loadCalibration();


// ==========================================
// CANVAS
// ==========================================

const WIDTH = canvas.width;
const HEIGHT = canvas.height;

const CENTER_X = WIDTH / 2;
const CENTER_Y = HEIGHT / 2;

let animationFrame = null;


// ==========================================
// CALIBRATION UI
// ==========================================

function createCalibrationUI() {

    const panel = document.createElement("div");

    panel.className = "calibration";

    panel.innerHTML = `
        <h3>Voltage Calibration</h3>

        <div class="calibration-controls">
            <button id="captureZero">Capture Zero</button>

            <label>
                Known Voltage:
                <input
                    type="number"
                    id="knownVoltage"
                    value="1.000"
                    step="0.001"
                >
                V
            </label>

            <button id="captureReference">
                Capture Reference
            </button>
        </div>

        <div class="calibration-controls">
            <button id="saveCalibration">
                Save Calibration
            </button>

            <button id="resetCalibration">
                Reset Calibration
            </button>
        </div>

        <div class="calibration-status" id="calibrationStatus"></div>

        <div class="warning">
            Calibration instructions: First connect the input to a verified
            zero-volt reference and capture zero. Then apply a known,
            safe DC voltage and capture the reference. Never exceed the
            safe input range of your circuit or the Nano's A0 pin.
        </div>
    `;

    valueDisplay.after(panel);

    document.getElementById("captureZero")
        .addEventListener("click", captureZero);

    document.getElementById("captureReference")
        .addEventListener("click", captureReference);

    document.getElementById("saveCalibration")
        .addEventListener("click", saveCalibration);

    document.getElementById("resetCalibration")
        .addEventListener("click", resetCalibration);

    updateCalibrationStatus();
}

createCalibrationUI();


// ==========================================
// CALIBRATION FUNCTIONS
// ==========================================

function loadCalibration() {

    try {

        const saved = localStorage.getItem(CALIBRATION_KEY);

        if (!saved) return;

        const parsed = JSON.parse(saved);

        if (
            Number.isFinite(parsed.zeroADC) &&
            Number.isFinite(parsed.countsPerVolt) &&
            parsed.countsPerVolt !== 0
        ) {
            calibration = {
                zeroADC: parsed.zeroADC,
                countsPerVolt: parsed.countsPerVolt,
                calibrated: parsed.calibrated === true
            };
        }

    } catch (error) {

        console.warn("Could not load calibration:", error);

    }
}


function getAverageADC() {

    if (recentADC.length === 0) {
        return null;
    }

    let total = 0;

    for (let i = 0; i < recentADC.length; i++) {
        total += recentADC[i];
    }

    return total / recentADC.length;
}


function updateCalibrationStatus() {

    const status = document.getElementById("calibrationStatus");

    if (!status) return;

    status.innerHTML = `
        Zero ADC: ${calibration.zeroADC.toFixed(2)}<br>
        Counts per Volt: ${calibration.countsPerVolt.toFixed(4)}<br>
        Calibration: ${calibration.calibrated ? "Calibrated" : "Not calibrated"}<br>
        Recent ADC Average: ${
            getAverageADC() === null
                ? "Waiting for samples"
                : getAverageADC().toFixed(2)
        }
    `;
}


function captureZero() {

    if (!streaming || !connected) {

        alert("Connect the Nano and start sampling first.");

        return;
    }

    const average = getAverageADC();

    if (average === null || recentADC.length < 20) {

        alert("Not enough samples. Wait for the readings to stabilize.");

        return;
    }

    calibration.zeroADC = average;
    calibration.calibrated = false;

    updateCalibrationStatus();

    updateValueDisplay();

    alert(
        "Zero captured.\nADC: " + average.toFixed(2) +
        "\nNow apply a known DC reference voltage."
    );
}


function captureReference() {

    if (!streaming || !connected) {

        alert("Connect the Nano and start sampling first.");

        return;
    }

    const knownVoltage = Number(
        document.getElementById("knownVoltage").value
    );

    if (!Number.isFinite(knownVoltage) || knownVoltage === 0) {

        alert("Enter a valid non-zero reference voltage.");

        return;
    }

    const average = getAverageADC();

    if (average === null || recentADC.length < 20) {

        alert("Not enough samples. Wait for the readings to stabilize.");

        return;
    }

    const difference = average - calibration.zeroADC;

    if (Math.abs(difference) < 2) {

        alert("ADC difference is too small. Check your reference voltage.");

        return;
    }

    const countsPerVolt = difference / knownVoltage;

    if (
        !Number.isFinite(countsPerVolt) ||
        Math.abs(countsPerVolt) < 0.01 ||
        Math.abs(countsPerVolt) > 1023
    ) {

        alert("Calibration result is outside the allowed range.");

        return;
    }

    calibration.countsPerVolt = countsPerVolt;
    calibration.calibrated = true;

    updateCalibrationStatus();

    updateValueDisplay();

    alert(
        "Reference captured successfully.\n" +
        "ADC: " + average.toFixed(2) + "\n" +
        "Counts per Volt: " + countsPerVolt.toFixed(4)
    );
}


function saveCalibration() {

    try {

        localStorage.setItem(
            CALIBRATION_KEY,
            JSON.stringify(calibration)
        );

        alert("Calibration saved.");

    } catch (error) {

        console.error(error);

        alert("Could not save calibration in this browser.");
    }
}


function resetCalibration() {

    calibration = {
        zeroADC: DEFAULT_ZERO_ADC,
        countsPerVolt: 8.4,
        calibrated: false
    };

    try {
        localStorage.removeItem(CALIBRATION_KEY);
    } catch (error) {
        console.warn(error);
    }

    updateCalibrationStatus();

    updateValueDisplay();
}


// ==========================================
// VOLTAGE CONVERSION
// ==========================================

function adcToVoltage(adc) {

    if (calibration.calibrated) {

        return (
            (adc - calibration.zeroADC) /
            calibration.countsPerVolt
        );

    }

    // Provisional estimate, not a verified calibration.
    return (
        (adc - calibration.zeroADC) *
        ADC_REFERENCE /
        ADC_MAX *
        21
    );
}


// ==========================================
// SAMPLE HANDLING
// ==========================================

function addSample(adc) {

    if (adc > ADC_MAX) return;

    latestADC = adc;

    latestVoltage = adcToVoltage(adc);

    // Update circular buffer
    if (sampleCount === MAX_SAMPLES) {

        totalADC -= samples[sampleIndex];

    } else {

        sampleCount++;
    }

    samples[sampleIndex] = adc;

    totalADC += adc;

    sampleIndex++;

    if (sampleIndex >= MAX_SAMPLES) {
        sampleIndex = 0;
    }

    averageADC = totalADC / sampleCount;

    // Recent calibration samples
    recentADC.push(adc);

    if (recentADC.length > MAX_RECENT_ADC) {
        recentADC.shift();
    }

    // Sample rate estimation
    rateCounter++;

    const now = performance.now();

    const elapsed = now - rateStartTime;

    if (elapsed >= 500) {

        measuredSampleRate =
            rateCounter / (elapsed / 1000);

        rateCounter = 0;

        rateStartTime = now;
    }

    if (!paused) {
        requestDraw();
    }

    updateUI();
    // updateValueDisplay();
}


// ==========================================
// VALUE DISPLAY
// ==========================================

function updateValueDisplay() {

    const voltage = adcToVoltage(latestADC);

    valueDisplay.textContent =
        `ADC: ${latestADC} | ` +
        `Voltage: ${voltage.toFixed(3)} V | ` +
        `Average ADC: ${averageADC.toFixed(1)} | ` +
        `Rate: ${measuredSampleRate.toFixed(0)} S/s`;

    updateCalibrationStatus();
}

let lastUIUpdate = 0;

function updateUI() {
    const now = performance.now();

    if (now - lastUIUpdate < 100) return;

    lastUIUpdate = now;

    updateValueDisplay();
}


// ==========================================
// BINARY PACKET PARSER
// Packet:
// A5 5A COUNT ADC_LOW ADC_HIGH ...
// ==========================================

let parserState = 0;

let packetCount = 0;
let packetSamplesRead = 0;
let lowByte = 0;


function parseSerialBytes(data) {

    for (let i = 0; i < data.length; i++) {

        const byte = data[i];

        switch (parserState) {

            // Wait for first header byte
            case 0:

                if (byte === HEADER_1) {
                    parserState = 1;
                }

                break;


            // Wait for second header byte
            case 1:

                if (byte === HEADER_2) {

                    parserState = 2;

                } else if (byte === HEADER_1) {

                    parserState = 1;

                } else {

                    parserState = 0;
                }

                break;


            // Read sample count
            case 2:

                packetCount = byte;

                packetSamplesRead = 0;

                if (packetCount === 0) {

                    parserState = 0;

                } else {

                    parserState = 3;
                }

                break;


            // Read ADC low byte
            case 3:

                lowByte = byte;

                parserState = 4;

                break;


            // Read ADC high byte
            case 4: {

                const adc = lowByte | (byte << 8);

                addSample(adc);

                packetSamplesRead++;

                if (packetSamplesRead >= packetCount) {

                    parserState = 0;

                } else {

                    parserState = 3;
                }

                break;
            }
        }
    }
}


// ==========================================
// SERIAL READING
// ==========================================

async function readSerial() {

    if (!port || !port.readable) return;

    reader = port.readable.getReader();

    try {

        while (connected) {

            const { value, done } = await reader.read();

            if (done) break;

            if (value) {
                parseSerialBytes(value);
            }
        }

    } catch (error) {

        if (connected) {
            console.error("Serial read error:", error);
        }

    } finally {

        try {
            reader.releaseLock();
        } catch (error) {
            console.warn(error);
        }

        reader = null;
    }
}


// ==========================================
// SERIAL COMMANDS
// ==========================================

async function sendCommand(command) {

    if (!writer || !connected) return;

    try {

        await writer.write(
            new Uint8Array([command.charCodeAt(0)])
        );

    } catch (error) {

        console.error("Command error:", error);

    }
}


// ==========================================
// CONNECT NANO
// ==========================================

async function connectNano() {

    if (!("serial" in navigator)) {

        alert(
            "Web Serial is not supported in this browser. " +
            "Use Chrome or Edge on HTTPS or localhost."
        );

        return;
    }

    try {

        port = await navigator.serial.requestPort();

        await port.open({
            baudRate: BAUD_RATE
        });

        connected = true;

        writer = port.writable.getWriter();

        connectBtn.disabled = true;

        disconnectBtn.disabled = false;

        streamBtn.disabled = false;

        pauseBtn.disabled = false;

        await sendCommand("0");

        streaming = false;

        streamBtn.textContent = "Start Sampling";

        readTask = readSerial();

        console.log("Nano connected.");

    } catch (error) {

        console.error("Connection error:", error);

        alert("Could not connect to Arduino Nano.");

        connected = false;

        if (writer) {

            try {
                writer.releaseLock();
            } catch (e) {}

            writer = null;
        }

        if (port) {

            try {
                await port.close();
            } catch (e) {}
        }

        port = null;
    }
}


// ==========================================
// START / STOP SAMPLING
// ==========================================

async function toggleStreaming() {

    if (!connected) {

        alert("Connect the Nano first.");

        return;
    }

    if (!streaming) {

        streaming = true;

        streamBtn.textContent = "Stop Sampling";

        rateCounter = 0;

        rateStartTime = performance.now();

        await sendCommand("1");

    } else {

        streaming = false;

        streamBtn.textContent = "Start Sampling";

        await sendCommand("0");
    }
}


// ==========================================
// DISCONNECT
// ==========================================

async function disconnectNano() {

    if (!connected) return;

    streaming = false;

    connected = false;

    streamBtn.textContent = "Start Sampling";

    try {

        if (writer) {

            await writer.write(
                new Uint8Array([48])
            );

            writer.releaseLock();

            writer = null;
        }

    } catch (error) {

        console.warn("Writer cleanup:", error);
    }

    try {

        if (reader) {
            await reader.cancel();
        }

    } catch (error) {

        console.warn("Reader cleanup:", error);
    }

    try {

        if (port) {
            await port.close();
        }

    } catch (error) {

        console.warn("Port close:", error);
    }

    reader = null;
    writer = null;
    port = null;

    connectBtn.disabled = false;

    disconnectBtn.disabled = true;

    streamBtn.disabled = true;

    pauseBtn.disabled = true;

    console.log("Nano disconnected.");
}


// ==========================================
// PAUSE DISPLAY
// ==========================================

function togglePause() {

    paused = !paused;

    pauseBtn.textContent = paused ? "Resume" : "Pause";

    if (!paused) {
        requestDraw();
    }
}


// ==========================================
// DRAW GRID
// ==========================================

function drawGrid() {

    ctx.fillStyle = "#050505";

    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.lineWidth = 1;

    // Vertical grid
    for (let x = 0; x <= WIDTH; x += 100) {

        ctx.beginPath();

        ctx.strokeStyle = x === CENTER_X
            ? "#555"
            : "#252525";

        ctx.moveTo(x, 0);

        ctx.lineTo(x, HEIGHT);

        ctx.stroke();
    }

    // Horizontal grid
    for (let y = 0; y <= HEIGHT; y += 50) {

        ctx.beginPath();

        ctx.strokeStyle = y === CENTER_Y
            ? "#555"
            : "#252525";

        ctx.moveTo(0, y);

        ctx.lineTo(WIDTH, y);

        ctx.stroke();
    }

    // Center reference point
    ctx.fillStyle = "#888";

    ctx.fillRect(CENTER_X - 2, CENTER_Y - 2, 4, 4);
}


// ==========================================
// GET SAMPLE FROM CIRCULAR BUFFER
// ==========================================

function getSampleFromEnd(offset) {

    let index = sampleIndex - 1 - offset;

    while (index < 0) {
        index += MAX_SAMPLES;
    }

    return samples[index];
}


// ==========================================
// DRAW WAVEFORM
// ==========================================

function drawWaveform() {

    drawGrid();

    if (sampleCount < 2) return;

    const selectedTimeDiv = Number(timeDiv.value);

    const selectedVoltsDiv = Number(voltsDiv.value);

    // Ten horizontal divisions across the display
    const displayTimeMs = selectedTimeDiv * 10;

    let visibleSamples = Math.round(
        measuredSampleRate * displayTimeMs / 1000
    );

    // Fallback before sample rate has been measured
    if (visibleSamples < 2) {
        visibleSamples = Math.min(sampleCount, 500);
    }

    visibleSamples = Math.min(
        visibleSamples,
        sampleCount,
        MAX_SAMPLES
    );

    const pixelsPerVolt = 50 / selectedVoltsDiv;

    ctx.beginPath();

    ctx.strokeStyle = "#00ff88";

    ctx.lineWidth = 2;

    ctx.lineJoin = "round";

    ctx.lineCap = "round";

    for (let i = 0; i < visibleSamples; i++) {

        const offset = visibleSamples - 1 - i;

        const adc = getSampleFromEnd(offset);

        const voltage = adcToVoltage(adc);

        const x = (
            i / (visibleSamples - 1)
        ) * WIDTH;

        const y = CENTER_Y - (
            voltage * pixelsPerVolt
        );

        if (i === 0) {

            ctx.moveTo(x, y);

        } else {

            ctx.lineTo(x, y);
        }
    }

    ctx.stroke();

    // Current voltage marker
    const markerY = CENTER_Y -
        (latestVoltage * pixelsPerVolt);

    if (markerY >= 0 && markerY <= HEIGHT) {

        ctx.fillStyle = "#ffffff";

        ctx.beginPath();

        ctx.arc(WIDTH - 5, markerY, 4, 0, Math.PI * 2);

        ctx.fill();
    }
}


// ==========================================
// DRAW SCHEDULER
// ==========================================

// let drawPending = false;

// function requestDraw() {

//     if (drawPending) return;

//     drawPending = true;

//     animationFrame = requestAnimationFrame(() => {

//         drawPending = false;

//         if (!paused) {
//             drawWaveform();
//         }
//     });
// }


// ==========================================
// CONTROL EVENTS
// ==========================================

let drawPending = false;
let lastDrawTime = 0;

function requestDraw() {

    if (drawPending) return;

    const now = performance.now();

    if (now - lastDrawTime < 33) return;

    drawPending = true;

    animationFrame = requestAnimationFrame(() => {

        drawPending = false;

        lastDrawTime = performance.now();

        if (!paused) {
            drawWaveform();
        }
    });
}

connectBtn.addEventListener(
    "click",
    connectNano
);

streamBtn.addEventListener(
    "click",
    toggleStreaming
);

pauseBtn.addEventListener(
    "click",
    togglePause
);

disconnectBtn.addEventListener(
    "click",
    disconnectNano
);

timeDiv.addEventListener(
    "change",
    requestDraw
);

voltsDiv.addEventListener(
    "change",
    requestDraw
);


// ==========================================
// INITIAL STATE
// ==========================================

disconnectBtn.disabled = true;

streamBtn.disabled = true;

pauseBtn.disabled = true;

drawGrid();

updateValueDisplay();

console.log("Web Oscilloscope ready.");
