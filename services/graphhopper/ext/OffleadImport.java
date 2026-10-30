// Offlead's GraphHopper import: the custom areas become encoded values.
//
// GraphHopper 11.1 tests a model's `in_<area>` on every request: it writes every
// area into the request's model as text and builds new point-in-polygon indexes
// for it, so a UK round trip took 27 s and several GB of heap
// (docs/evidence/GH-WEEKLY). This import tests every edge against every area
// once, while importing, and stores the answer in a boolean encoded value
// `offlead_<area>` (offlead_green, offlead_busy, offlead_water,
// offlead_residential), which the models use instead of `in_<area>`.
//
//   java -cp graphhopper-web-11.1.jar:<these classes> OffleadImport import config.yml
//   java -cp graphhopper-web-11.1.jar OffleadImport.java import config.yml   (Java's source launcher, no javac)
//
// config.yml lists offlead_<area> in graph.encoded_values and names the folder of
// the <area>.geojson files in offlead.areas.directory (override it with
// -Ddw.graphhopper.offlead.areas.directory=...); custom_areas.directory stays
// empty. The server is the stock jar (`java -jar graphhopper-web-11.1.jar server
// config.yml`): it reads the encoded values from the graph and loads no area.
//
// The same answer as `in_<area>`. An edge is in an area by GraphHopper's own
// rule, CustomWeightingHelper.in, which is called here: the tower nodes' box
// against the area's box, then the edge's whole geometry (rounded to 6 decimals)
// against the area with JTS's PreparedPolygon.intersects. Only the last step is
// done differently, and it gives the same answer: an area is the areas tool's
// cell pieces (pipeline/spikes/graphhopper/areas.java) in one MultiPolygon, and
// PreparedPolygon.intersects(line) is (a) the line's first point is inside or on
// the area, by counting ray crossings over every ring (even-odd), or (b) a
// segment of the line meets a segment of a ring. The crossings over all rings are
// the sum of the crossings over each piece, and a segment meets a ring of the
// whole exactly when it meets a ring of one piece, so both are computed over the
// pieces whose box meets the edge's box (a grid index), with JTS's own
// RayCrossingCounter and RobustLineIntersector (or the piece's own JTS indexes
// for big pieces). docs/evidence/GH-EV compares every edge with
// CustomWeightingHelper.in on the whole MultiPolygon.
//
// The edges are tested in parallel, one area at a time (one area's geometry in
// memory at once), after the graph is sorted (the edge ids are final) and before
// the subnetwork step, which then reads the values instead of testing areas.
//
// Two more values come from each way's own tags, not from an area (T39, the
// "well-lit" loop option): `offlead_lit` (lit=yes, 24/7, automatic, limited,
// interval, a schedule ...) and `offlead_unlit` (lit=no or disused). A way with
// no lit tag gets neither: untagged is not unlit (most lit streets are not
// tagged, docs/evidence/T39). They are set while the extract is read, as
// GraphHopper's own tag values (road_class, surface) are.
import com.carrotsearch.hppc.IntArrayList;
import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.graphhopper.GraphHopper;
import com.graphhopper.GraphHopperConfig;
import com.graphhopper.application.GraphHopperServerConfiguration;
import com.graphhopper.http.GraphHopperBundle;
import com.graphhopper.reader.ReaderWay;
import com.graphhopper.routing.ev.BooleanEncodedValue;
import com.graphhopper.routing.ev.DefaultImportRegistry;
import com.graphhopper.routing.ev.EdgeIntAccess;
import com.graphhopper.routing.ev.ImportRegistry;
import com.graphhopper.routing.ev.ImportUnit;
import com.graphhopper.routing.ev.SimpleBooleanEncodedValue;
import com.graphhopper.routing.util.EncodingManager;
import com.graphhopper.routing.util.parsers.TagParser;
import com.graphhopper.routing.weighting.custom.CustomWeightingHelper;
import com.graphhopper.storage.BaseGraph;
import com.graphhopper.storage.IntsRef;
import io.dropwizard.core.Application;
import io.dropwizard.core.cli.ConfiguredCommand;
import io.dropwizard.core.setup.Bootstrap;
import io.dropwizard.core.setup.Environment;
import net.sourceforge.argparse4j.inf.Namespace;
import org.locationtech.jts.algorithm.LineIntersector;
import org.locationtech.jts.algorithm.RayCrossingCounter;
import org.locationtech.jts.algorithm.RobustLineIntersector;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.Envelope;
import org.locationtech.jts.geom.Geometry;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.LineString;
import org.locationtech.jts.geom.LinearRing;
import org.locationtech.jts.geom.Location;
import org.locationtech.jts.geom.MultiPolygon;
import org.locationtech.jts.geom.Polygon;
import org.locationtech.jts.geom.prep.PreparedPolygon;
import org.locationtech.jts.noding.SegmentStringUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ForkJoinPool;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

public final class OffleadImport extends Application<GraphHopperServerConfiguration> {
    static final String PREFIX = "offlead_";
    static final String AREAS_KEY = "offlead.areas.directory";
    /** Set from the way's lit tag (not an area): lit=yes and the like. */
    static final String LIT = "offlead_lit";
    /** Set from the way's lit tag (not an area): lit=no or lit=disused. */
    static final String UNLIT = "offlead_unlit";
    /** The offlead_* values that come from way tags; every other offlead_<name> is an area. */
    static final Set<String> WAY_TAG_VALUES = Set.of(LIT, UNLIT);
    static final Set<String> LIT_YES = Set.of("yes", "24/7", "automatic", "limited", "interval",
            "sunset-sunrise", "dusk-dawn");
    static final Set<String> LIT_NO = Set.of("no", "disused");
    /** Pieces with more points than this are tested with JTS's indexes (built on first use); smaller ones directly. */
    static final int INDEXED_POINTS = 64;
    /** The grid of the piece index, in degrees (the areas tool's cell); larger for very large areas. */
    static final double CELL_DEG = 0.02;
    static final Logger LOG = LoggerFactory.getLogger(OffleadImport.class);

    public static void main(String[] args) throws Exception {
        new OffleadImport().run(args);
    }

    @Override
    public void initialize(Bootstrap<GraphHopperServerConfiguration> bootstrap) {
        // Reads config.yml (and the -Ddw.* overrides) as the stock application does.
        bootstrap.addBundle(new GraphHopperBundle());
        bootstrap.addCommand(new ImportCommand());
    }

    @Override
    protected void addDefaultCommands(Bootstrap<GraphHopperServerConfiguration> bootstrap) {
        // Only `import`: the stock jar serves the graph.
    }

    @Override
    public void run(GraphHopperServerConfiguration configuration, Environment environment) {
    }

    static final class ImportCommand extends ConfiguredCommand<GraphHopperServerConfiguration> {
        ImportCommand() {
            super("import", "imports the graph, with the custom areas as encoded values (offlead_<area>)");
        }

        @Override
        protected void run(Bootstrap<GraphHopperServerConfiguration> bootstrap, Namespace namespace,
                           GraphHopperServerConfiguration configuration) {
            GraphHopperConfig config = configuration.getGraphHopperConfiguration();
            // GraphHopper would also load them: twice the memory, and a profile hash
            // the server (which has no areas) would not match.
            if (!config.getString("custom_areas.directory", "").isEmpty())
                throw new IllegalArgumentException("custom_areas.directory must be empty: the areas are read from "
                        + AREAS_KEY + " and stored as encoded values");
            new AreaGraphHopper(config.getString(AREAS_KEY, "")).init(config).importAndClose();
        }
    }

    /** GraphHopper that knows the offlead_<area> encoded values and sets them after reading the extract. */
    static final class AreaGraphHopper extends GraphHopper {
        private final String areasDirectory;

        AreaGraphHopper(String areasDirectory) {
            this.areasDirectory = areasDirectory;
            ImportRegistry stock = new DefaultImportRegistry();
            setImportRegistry(name -> {
                if (WAY_TAG_VALUES.contains(name))
                    return ImportUnit.create(name, props -> new SimpleBooleanEncodedValue(name),
                            (lookup, props) -> new LitParser(lookup.getBooleanEncodedValue(name), name.equals(LIT)));
                if (name.startsWith(PREFIX))
                    return ImportUnit.create(name, props -> new SimpleBooleanEncodedValue(name), null);
                return stock.createImportUnit(name);
            });
        }

        @Override
        protected void postImportOSM() {
            super.postImportOSM(); // sorts the graph: the edge ids are final after it
            tagAreas(getBaseGraph(), getEncodingManager(), areasDirectory);
        }
    }

    /**
     * Sets `offlead_lit` (or `offlead_unlit`) from the way's lit tag. A schedule
     * ("Mo-Su 16:00-24:00", "sunset-01:00") counts as lit: it is lit in the evening.
     */
    static final class LitParser implements TagParser {
        private final BooleanEncodedValue ev;
        private final boolean lit;

        LitParser(BooleanEncodedValue ev, boolean lit) {
            this.ev = ev;
            this.lit = lit;
        }

        static boolean isLit(String value) {
            if (value == null) return false;
            String v = value.trim().toLowerCase(Locale.ROOT);
            return LIT_YES.contains(v) || (!LIT_NO.contains(v) && v.matches(".*\\d.*"));
        }

        static boolean isUnlit(String value) {
            return value != null && LIT_NO.contains(value.trim().toLowerCase(Locale.ROOT));
        }

        @Override
        public void handleWayTags(int edgeId, EdgeIntAccess access, ReaderWay way, IntsRef relationFlags) {
            String value = way.getTag("lit");
            if (lit ? isLit(value) : isUnlit(value)) ev.setBool(false, edgeId, access, true);
        }
    }

    static void tagAreas(BaseGraph graph, EncodingManager em, String directory) {
        List<BooleanEncodedValue> evs = em.getEncodedValues().stream()
                .filter(ev -> ev.getName().startsWith(PREFIX) && !WAY_TAG_VALUES.contains(ev.getName()))
                .map(ev -> (BooleanEncodedValue) ev)
                .toList();
        if (evs.isEmpty()) {
            LOG.warn("no {}<area> in graph.encoded_values: no areas imported", PREFIX);
            return;
        }
        String names = evs.stream().map(BooleanEncodedValue::getName).collect(Collectors.joining(", "));
        if (directory.isEmpty())
            throw new IllegalArgumentException(AREAS_KEY + " is not set, but graph.encoded_values has " + names);
        EdgeIntAccess access = graph.getEdgeAccess();
        int edges = graph.getEdges();
        boolean[] in = new boolean[edges];
        long start = System.nanoTime();
        for (BooleanEncodedValue ev : evs) {
            String area = ev.getName().substring(PREFIX.length());
            long t0 = System.nanoTime();
            Geometry geometry = readArea(Paths.get(directory, area + ".geojson"), area);
            PreparedPolygon prepared = geometry instanceof MultiPolygon multi
                    ? new PiecewisePolygon(multi)
                    : new PreparedPolygon((Polygon) geometry);
            com.graphhopper.util.shapes.Polygon polygon = new com.graphhopper.util.shapes.Polygon(prepared);
            long t1 = System.nanoTime();
            IntStream.range(0, edges).parallel().forEach(edge ->
                    in[edge] = CustomWeightingHelper.in(polygon, graph.getEdgeIteratorState(edge, Integer.MIN_VALUE)));
            int count = 0;
            for (int edge = 0; edge < edges; edge++) {
                ev.setBool(false, edge, access, in[edge]);
                if (in[edge]) count++;
            }
            LOG.info("{}: {} pieces, {} points, read in {} s; {} of {} edges in the area, tested in {} s",
                    ev.getName(), geometry.getNumGeometries(), geometry.getNumPoints(), secs(t1 - t0),
                    count, edges, secs(System.nanoTime() - t1));
        }
        LOG.info("areas as encoded values ({}) in {} s, {} threads", names, secs(System.nanoTime() - start),
                ForkJoinPool.getCommonPoolParallelism() + 1);
    }

    private static String secs(long nanos) {
        return String.format("%.1f", nanos / 1e9);
    }

    // ---- reading an area ------------------------------------------------------

    /**
     * The geometry of the feature `id` in a GeoJSON file (a FeatureCollection or
     * a Feature), read as a stream: a UK area file is up to half a gigabyte. The
     * polygons are built as GraphHopper's GeoJSON reader builds them.
     */
    static Geometry readArea(Path file, String id) {
        GeometryFactory factory = new GeometryFactory();
        List<Geometry> found = new ArrayList<>();
        try (JsonParser p = new JsonFactory().createParser(file.toFile())) {
            if (p.nextToken() != JsonToken.START_OBJECT)
                throw new IllegalArgumentException(file + ": not a GeoJSON object");
            Object[] root = feature(p, factory, found, id);
            if ("Feature".equals(root[2]) && id.equals(root[0]) && root[1] != null) found.add((Geometry) root[1]);
        } catch (IOException e) {
            throw new UncheckedIOException("cannot read the area " + file, e);
        }
        if (found.size() != 1)
            throw new IllegalArgumentException(file + ": expected one feature with id \"" + id + "\", found " + found.size());
        return found.get(0);
    }

    /** The object the parser is on: [id, geometry, type]; the features of a "features" array go to `found`. */
    private static Object[] feature(JsonParser p, GeometryFactory factory, List<Geometry> found, String id) throws IOException {
        Object[] out = new Object[3];
        while (p.nextToken() == JsonToken.FIELD_NAME) {
            String field = p.currentName();
            JsonToken t = p.nextToken();
            switch (field) {
                case "id" -> out[0] = p.getValueAsString();
                case "type" -> out[2] = p.getValueAsString();
                case "geometry" -> out[1] = t == JsonToken.START_OBJECT ? geometry(p, factory) : null;
                case "features" -> {
                    while (p.nextToken() == JsonToken.START_OBJECT) {
                        Object[] f = feature(p, factory, found, id);
                        if (id.equals(f[0]) && f[1] != null) found.add((Geometry) f[1]);
                    }
                }
                default -> p.skipChildren();
            }
        }
        return out;
    }

    private static Geometry geometry(JsonParser p, GeometryFactory factory) throws IOException {
        String type = null;
        List<Polygon> polygons = new ArrayList<>();
        while (p.nextToken() == JsonToken.FIELD_NAME) {
            String field = p.currentName();
            JsonToken t = p.nextToken();
            if (field.equals("type")) type = p.getValueAsString();
            else if (field.equals("coordinates") && t == JsonToken.START_ARRAY) coordinates(p, factory, polygons);
            else p.skipChildren();
        }
        if ("Polygon".equals(type) && polygons.size() == 1) return polygons.get(0);
        if ("MultiPolygon".equals(type)) return factory.createMultiPolygon(polygons.toArray(new Polygon[0]));
        throw new IllegalArgumentException("an area must be a Polygon or a MultiPolygon, not " + type);
    }

    /**
     * The array the parser is on, to its end: a position gives a Coordinate, a
     * ring a Coordinate[], and a polygon is built and added to `polygons`.
     */
    private static Object coordinates(JsonParser p, GeometryFactory factory, List<Polygon> polygons) throws IOException {
        JsonToken t = p.nextToken();
        if (t == JsonToken.VALUE_NUMBER_FLOAT || t == JsonToken.VALUE_NUMBER_INT) {
            double x = p.getDoubleValue();
            p.nextToken();
            double y = p.getDoubleValue();
            while (p.nextToken() != JsonToken.END_ARRAY) {
                // an elevation: not used by a 2D test
            }
            return new Coordinate(x, y);
        }
        List<Object> items = new ArrayList<>();
        for (; t == JsonToken.START_ARRAY; t = p.nextToken()) items.add(coordinates(p, factory, polygons));
        if (t != JsonToken.END_ARRAY) throw new IllegalArgumentException("bad GeoJSON coordinates");
        // An empty ring: the areas tool writes a few empty pieces ([[]]), which GraphHopper reads as empty polygons.
        if (items.isEmpty()) return new Coordinate[0];
        if (items.get(0) instanceof Coordinate) return items.toArray(new Coordinate[0]);
        if (items.get(0) instanceof Coordinate[] shell) {
            LinearRing[] holes = new LinearRing[items.size() - 1];
            for (int i = 1; i < items.size(); i++) holes[i - 1] = factory.createLinearRing((Coordinate[]) items.get(i));
            polygons.add(factory.createPolygon(factory.createLinearRing(shell), holes));
        }
        return null;
    }

    // ---- testing an edge ------------------------------------------------------

    /**
     * A MultiPolygon area whose intersects(line) answers what
     * PreparedPolygon(area).intersects(line) answers, from the pieces near the
     * line only. Thread-safe: JTS builds a big piece's indexes under a lock.
     */
    static final class PiecewisePolygon extends PreparedPolygon {
        private final Polygon[] pieces;
        private final PreparedPolygon[] indexed;
        private final double[] minX, minY, maxX, maxY;
        private final Envelope envelope;
        private final double x0, y0, cell;
        private final int nx, ny;
        private final int[] cellStart, cellPieces;

        PiecewisePolygon(MultiPolygon area) {
            super(area);
            int n = area.getNumGeometries();
            pieces = new Polygon[n];
            indexed = new PreparedPolygon[n];
            minX = new double[n];
            minY = new double[n];
            maxX = new double[n];
            maxY = new double[n];
            for (int i = 0; i < n; i++) {
                Polygon piece = (Polygon) area.getGeometryN(i);
                Envelope e = piece.getEnvelopeInternal();
                pieces[i] = piece;
                if (piece.getNumPoints() > INDEXED_POINTS) indexed[i] = new PreparedPolygon(piece);
                minX[i] = e.getMinX();
                minY[i] = e.getMinY();
                maxX[i] = e.getMaxX();
                maxY[i] = e.getMaxY();
            }
            envelope = area.getEnvelopeInternal();
            x0 = envelope.getMinX();
            y0 = envelope.getMinY();
            // At most about 4 million cells, whatever the region.
            cell = Math.max(CELL_DEG, Math.sqrt(envelope.getWidth() * envelope.getHeight() / 4e6));
            nx = (int) (envelope.getWidth() / cell) + 1;
            ny = (int) (envelope.getHeight() / cell) + 1;
            // Every piece goes into each cell its box meets (compressed rows).
            cellStart = new int[nx * ny + 1];
            for (int i = 0; i < n; i++) {
                if (pieces[i].isEmpty()) continue; // no ring: never meets a line
                for (int cy = cellY(minY[i]); cy <= cellY(maxY[i]); cy++)
                    for (int cx = cellX(minX[i]); cx <= cellX(maxX[i]); cx++) cellStart[cy * nx + cx + 1]++;
            }
            for (int c = 0; c < nx * ny; c++) cellStart[c + 1] += cellStart[c];
            cellPieces = new int[cellStart[nx * ny]];
            int[] next = cellStart.clone();
            for (int i = 0; i < n; i++) {
                if (pieces[i].isEmpty()) continue;
                for (int cy = cellY(minY[i]); cy <= cellY(maxY[i]); cy++)
                    for (int cx = cellX(minX[i]); cx <= cellX(maxX[i]); cx++) cellPieces[next[cy * nx + cx]++] = i;
            }
        }

        private int cellX(double x) {
            return Math.max(0, Math.min(nx - 1, (int) Math.floor((x - x0) / cell)));
        }

        private int cellY(double y) {
            return Math.max(0, Math.min(ny - 1, (int) Math.floor((y - y0) / cell)));
        }

        /** The pieces whose box meets `e`, each once. */
        private IntArrayList near(Envelope e) {
            IntArrayList out = new IntArrayList();
            int cx0 = cellX(e.getMinX()), cx1 = cellX(e.getMaxX()), cy0 = cellY(e.getMinY()), cy1 = cellY(e.getMaxY());
            for (int cy = cy0; cy <= cy1; cy++)
                for (int cx = cx0; cx <= cx1; cx++)
                    for (int j = cellStart[cy * nx + cx], end = cellStart[cy * nx + cx + 1]; j < end; j++) {
                        int i = cellPieces[j];
                        // Taken in the first cell of the query that it is in.
                        if (cx != Math.max(cx0, cellX(minX[i])) || cy != Math.max(cy0, cellY(minY[i]))) continue;
                        if (minX[i] <= e.getMaxX() && maxX[i] >= e.getMinX() && minY[i] <= e.getMaxY() && maxY[i] >= e.getMinY())
                            out.add(i);
                    }
            return out;
        }

        @Override
        public boolean intersects(Geometry g) {
            if (!(g instanceof LineString line))
                throw new UnsupportedOperationException("only an edge's line is tested against an area");
            Envelope e = line.getEnvelopeInternal();
            if (!envelope.intersects(e)) return false;
            IntArrayList near = near(e);
            // (a) The line's first point: on a ring, or inside an odd number of pieces.
            Coordinate p = line.getCoordinate();
            boolean inside = false;
            for (int k = 0; k < near.size(); k++) {
                int i = near.get(k);
                if (p.x < minX[i] || p.x > maxX[i] || p.y < minY[i] || p.y > maxY[i]) continue;
                int location = locate(i, p);
                if (location == Location.BOUNDARY) return true;
                if (location == Location.INTERIOR) inside = !inside;
            }
            if (inside) return true;
            // (b) A segment of the line meets a segment of a ring.
            Coordinate[] points = line.getCoordinates();
            List<?> segments = null;
            LineIntersector li = new RobustLineIntersector();
            for (int k = 0; k < near.size(); k++) {
                int i = near.get(k);
                if (indexed[i] != null) {
                    if (segments == null) segments = SegmentStringUtil.extractSegmentStrings(line);
                    if (indexed[i].getIntersectionFinder().intersects(segments)) return true;
                } else if (meets(points, e, pieces[i], li)) {
                    return true;
                }
            }
            return false;
        }

        /** JTS's IndexedPointInAreaLocator.locate: ray crossings over every closed ring. */
        private int locate(int i, Coordinate p) {
            if (indexed[i] != null) return indexed[i].getPointLocator().locate(p);
            RayCrossingCounter counter = new RayCrossingCounter(p);
            Polygon piece = pieces[i];
            count(counter, piece.getExteriorRing());
            for (int h = 0; h < piece.getNumInteriorRing(); h++) count(counter, piece.getInteriorRingN(h));
            return counter.getLocation();
        }

        private static void count(RayCrossingCounter counter, LinearRing ring) {
            if (!ring.isClosed()) return;
            Coordinate[] c = ring.getCoordinates();
            for (int j = 1; j < c.length; j++) counter.countSegment(c[j - 1], c[j]);
        }

        /** JTS's FastSegmentSetIntersectionFinder: does any segment of the line meet a segment of a ring? */
        private static boolean meets(Coordinate[] line, Envelope e, Polygon piece, LineIntersector li) {
            if (meets(line, e, piece.getExteriorRing(), li)) return true;
            for (int h = 0; h < piece.getNumInteriorRing(); h++)
                if (meets(line, e, piece.getInteriorRingN(h), li)) return true;
            return false;
        }

        private static boolean meets(Coordinate[] line, Envelope e, LinearRing ring, LineIntersector li) {
            Coordinate[] r = ring.getCoordinates();
            for (int j = 1; j < r.length; j++) {
                if (!e.intersects(r[j - 1], r[j])) continue;
                for (int k = 1; k < line.length; k++) {
                    li.computeIntersection(line[k - 1], line[k], r[j - 1], r[j]);
                    if (li.hasIntersection()) return true;
                }
            }
            return false;
        }
    }
}
