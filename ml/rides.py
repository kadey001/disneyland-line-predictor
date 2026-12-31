"""Ride name <-> UUID mapping for the DCA training data.

UUIDs must match go-services/shared/filtered_rides.go (the themeparks API ids
that key ride_data_history and ride_prediction). CSV names come from
ride-data/disney_wait_times.csv; "Grizzly River Run" is the CSV spelling of
the ride the Go filter lists as "Gristle River Run" (same UUID).
"""

DCA_PARK_ID = "832fcd51-ea19-4e77-85c7-75d5843b127c"

# CSV ride name -> ride UUID
CSV_NAME_TO_RIDE_ID = {
    "Guardians of the Galaxy - Mission: BREAKOUT!": "b7678dab-5544-48d5-8fdc-c1a0127cfbcd",
    "Grizzly River Run": "b1d285a7-2444-4a7c-b7bb-d2d4d6428a85",
    "Incredicoaster": "5d07a2b1-49ca-4de7-9d32-6d08edf69b08",
    "Monsters, Inc. Mike & Sulley to the Rescue!": "40524fba-5d84-49e7-9204-f493dbe2d5a4",
    "Radiator Springs Racers": "c60c768b-3461-465c-8f4f-b44b087506fc",
    "WEB SLINGERS: A Spider-Man Adventure": "2295351d-ce6b-4c04-92d5-5b416372c5b5",
}

RIDE_ID_TO_NAME = {v: k for k, v in CSV_NAME_TO_RIDE_ID.items()}
