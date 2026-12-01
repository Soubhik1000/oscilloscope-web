// Arduino Nano / ATmega328P
// Binary oscilloscope streamer for Chrome Web Serial.
// Packet format: 0xA5, 0x5A, sample_count, then uint16 little-endian ADC samples.

const uint8_t INPUT_PIN = A0;
const uint8_t START_COMMAND = '1';
const uint8_t STOP_COMMAND = '0';
const uint8_t PACKET_HEADER_1 = 0xA5;
const uint8_t PACKET_HEADER_2 = 0x5A;
const uint8_t BATCH_SIZE = 32;

bool streaming = false;
uint16_t batch[BATCH_SIZE];

// void setup() {
//   // Serial.begin(115200);
//   Serial.begin(500000);
// }

void setup() {
  Serial.begin(1000000);
  ADCSRA = (ADCSRA & 0xF8) | 0x04;   // ADC prescaler 16 (about 1 MHz ADC clock)
}

void loop() {
  // Commands travel from browser to Arduino; binary samples travel in the
  // opposite direction, so ADC payload bytes cannot be mistaken for commands.
  while (Serial.available() > 0) {
    const char command = (char)Serial.read();

    if (command == START_COMMAND) {
      streaming = true;
    } else if (command == STOP_COMMAND) {
      streaming = false;
    }
  }

  if (!streaming) {
    return;
  }

  // Acquire a batch continuously. Serial transmission naturally limits the
  // sustained rate; the browser measures the actual received samples/second.
  for (uint8_t i = 0; i < BATCH_SIZE; i++) {
    batch[i] = analogRead(INPUT_PIN);
  }

  // Send one compact packet. Each ADC value uses 2 bytes (0..1023).
  Serial.write(PACKET_HEADER_1);
  Serial.write(PACKET_HEADER_2);
  Serial.write(BATCH_SIZE);

  for (uint8_t i = 0; i < BATCH_SIZE; i++) {
    Serial.write((uint8_t)(batch[i] & 0xFF));
    Serial.write((uint8_t)(batch[i] >> 8));
  }
}
