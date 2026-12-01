// Arduino Nano (ATmega328P) oscilloscope streamer.
// Free-running ADC + interrupt + ring buffer = evenly spaced samples, no gaps between bursts.
// Commands from browser: '1' start, '0' stop, 'A' 10-bit mode, 'B' 8-bit fast mode.
// Packets: A5 5A count + uint16 LE samples (10-bit) | A5 5B count + uint8 samples (8-bit)

#define BAUD 1000000UL          // must match BAUD in scope.js (try 500000 if your USB chip fails)
const uint8_t BATCH = 64;

volatile uint16_t buf[256];     // ring buffer, uint8_t indices wrap at 256 (atomic on AVR)
volatile uint8_t head = 0, tail = 0;
bool streaming = false;
bool mode8 = false;

ISR(ADC_vect) {
  uint8_t n = head + 1;
  if (n == tail) return;                       // buffer full: drop sample
  buf[head] = mode8 ? ADCH : ADC;              // 8-bit reads ADCH (left adjusted)
  head = n;
}

void startADC() {
  // 8-bit: prescaler 16 (~77 kS/s). 10-bit: prescaler 32 (~38 kS/s) at 1M baud, 16 at 2M baud.
  uint8_t ps = mode8 ? 0x04 : (BAUD >= 2000000UL ? 0x04 : 0x05);
  ADMUX = (1 << REFS0) | (mode8 ? (1 << ADLAR) : 0);   // AVcc reference, channel A0
  ADCSRB = 0;                                           // free running
  DIDR0 |= (1 << ADC0D);
  head = tail = 0;
  ADCSRA = (1 << ADEN) | (1 << ADATE) | (1 << ADIE) | ps | (1 << ADSC);
}

void stopADC() {
  ADCSRA &= ~((1 << ADATE) | (1 << ADIE));
}

void setup() {
  Serial.begin(BAUD);
}

void loop() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '1')      { streaming = true; startADC(); }
    else if (c == '0') { streaming = false; stopADC(); }
    else if (c == 'A' || c == 'B') {
      stopADC();
      mode8 = (c == 'B');
      if (streaming) startADC();
    }
  }
  if (!streaming) return;

  uint8_t avail = (uint8_t)(head - tail);
  if (avail < BATCH) return;

  uint8_t pkt[3 + BATCH * 2];
  pkt[0] = 0xA5;
  pkt[1] = mode8 ? 0x5B : 0x5A;
  pkt[2] = BATCH;
  uint8_t t = tail;
  for (uint8_t i = 0; i < BATCH; i++) {
    uint16_t s = buf[t++];
    if (mode8) pkt[3 + i] = (uint8_t)s;
    else { pkt[3 + 2 * i] = s & 0xFF; pkt[4 + 2 * i] = s >> 8; }
  }
  tail = t;
  Serial.write(pkt, 3 + BATCH * (mode8 ? 1 : 2));
}