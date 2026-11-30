import {
    parseLocationCoordinates,
} from "../../src/utils/locationCoordinates";

describe("parseLocationCoordinates", () => {
    test.each([
        [null, null],
        [undefined, undefined],
        ["", ""],
        [" ", " "],
        [0, 0],
        ["0", "0"],
        ["0.0000000", "0.0000000"],
        [null, 34.1024],
        [44.9521, null],
        [undefined, 34.1024],
        [44.9521, ""],
        [NaN, 34.1024],
        [Infinity, 34.1024],
        [44.9521, Infinity],
        [91, 34.1024],
        [-91, 34.1024],
        [44.9521, 181],
        [44.9521, -181],
        [false, false],
        [true, 34.1024],
        ["invalid", "invalid"],
    ])(
        "отклоняет некорректные координаты %p, %p",
        (lat, lng) => {
            expect(
                parseLocationCoordinates(lat, lng)
            ).toBeNull();
        }
    );

    test("принимает корректные числовые координаты", () => {
        expect(
            parseLocationCoordinates(44.9521, 34.1024)
        ).toEqual({
            latitude: 44.9521,
            longitude: 34.1024,
        });
    });

    test("принимает координаты DECIMAL из MySQL", () => {
        expect(
            parseLocationCoordinates(
                "44.9521000",
                "34.1024000"
            )
        ).toEqual({
            latitude: 44.9521,
            longitude: 34.1024,
        });
    });

    test("принимает координаты на экваторе", () => {
        expect(
            parseLocationCoordinates(0, 34)
        ).toEqual({
            latitude: 0,
            longitude: 34,
        });
    });

    test("принимает координаты на нулевом меридиане", () => {
        expect(
            parseLocationCoordinates(45, 0)
        ).toEqual({
            latitude: 45,
            longitude: 0,
        });
    });
});
